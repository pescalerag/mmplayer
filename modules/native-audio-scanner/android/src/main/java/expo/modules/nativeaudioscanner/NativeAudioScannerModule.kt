package expo.modules.nativeaudioscanner

import android.content.Context
import android.content.Intent
import android.content.ContentUris
import android.content.ContentValues
import android.media.RingtoneManager
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.PowerManager
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import android.util.Base64
import android.util.Log
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.RandomAccessFile
import android.media.MediaScannerConnection
import android.media.MediaMetadataRetriever
import android.graphics.Bitmap
import java.io.FileOutputStream
import android.app.Activity
import android.app.RecoverableSecurityException
import android.os.Build
import android.os.Environment
import android.os.StatFs
import org.jaudiotagger.audio.AudioFileIO
import org.jaudiotagger.audio.flac.FlacInfoReader
import org.jaudiotagger.audio.flac.FlacTagReader
import org.jaudiotagger.tag.FieldKey
import org.jaudiotagger.tag.images.AndroidArtwork
import expo.modules.kotlin.Promise

class NativeAudioScannerModule : Module() {
  private val REQUEST_CODE_WRITE = 1928

  private var castWakeLock: PowerManager.WakeLock? = null
  private var castWifiLock: WifiManager.WifiLock? = null

  @Volatile
  private var isBatchCancelled = false

  private var pendingPromise: Promise? = null
  private var pendingFilePath: String? = null
  private var pendingTitle: String? = null
  private var pendingArtist: String? = null
  private var pendingAlbum: String? = null
  private var pendingYear: Int? = null
  private var pendingTrackNumber: Int? = null
  private var pendingGenre: String? = null
  private var pendingCoverArtPath: String? = null
  private var pendingAlbumArtist: String? = null
  private var pendingDiscNumber: Int? = null
  private var pendingBatchList: List<Map<String, Any?>>? = null
  private var pendingBatchIndex: Int = 0

  private fun clearPending() {
    pendingPromise = null
    pendingFilePath = null
    pendingTitle = null
    pendingArtist = null
    pendingAlbum = null
    pendingYear = null
    pendingTrackNumber = null
    pendingGenre = null
    pendingCoverArtPath = null
    pendingAlbumArtist = null
    pendingDiscNumber = null
    pendingBatchList = null
    pendingBatchIndex = 0
  }

  companion object {
    private val AUDIO_EXTENSIONS = setOf(
      "mp3", "flac", "m4a", "aac", "ogg", "opus", "wav", "wma", "alac", "aiff", "aif", "mka", "mp4"
    )
  }

  private fun getStorageRoots(context: Context): List<File> {
    val roots = mutableListOf<File>()
    try {
      val primary = Environment.getExternalStorageDirectory()
      if (primary != null && primary.exists() && primary.canRead()) {
        roots.add(primary)
      }
    } catch (e: Exception) {
      Log.w("NativeAudioScanner", "Error accessing primary storage: ${e.message}")
    }

    try {
      val externalDirs = androidx.core.content.ContextCompat.getExternalFilesDirs(context, null)
      for (dir in externalDirs) {
        if (dir != null) {
          var cur: File? = dir
          while (cur != null && !cur.name.equals("Android", ignoreCase = true)) {
            cur = cur.parentFile
          }
          val sdRoot = cur?.parentFile
          if (sdRoot != null && sdRoot.exists() && sdRoot.canRead() && !roots.contains(sdRoot)) {
            roots.add(sdRoot)
          }
        }
      }
    } catch (e: Exception) {
      Log.w("NativeAudioScanner", "Error finding external storage roots: ${e.message}")
    }
    return roots
  }

  private fun collectAudioFilesFromDisk(rootDir: File, maxDepth: Int = 10): List<File> {
    val result = mutableListOf<File>()
    val queue = java.util.ArrayDeque<Pair<File, Int>>()
    queue.add(Pair(rootDir, 0))

    while (queue.isNotEmpty()) {
      val item = queue.poll() ?: continue
      val dir = item.first
      val depth = item.second
      if (depth > maxDepth) continue

      val name = dir.name
      // Skip hidden folders (e.g. .thumbnails, .trash, .git)
      if (name.startsWith(".") && name != "." && name != "..") continue
      // Skip only Android/data and Android/obb, but ALLOW Android/media
      val parentName = dir.parentFile?.name
      if (parentName.equals("Android", ignoreCase = true) &&
          (name.equals("data", ignoreCase = true) || name.equals("obb", ignoreCase = true))) {
        continue
      }

      val files = try {
        dir.listFiles()
      } catch (e: Exception) {
        null
      } ?: continue

      // If directory has .nomedia, skip it and its subdirectories
      var hasNoMedia = false
      for (f in files) {
        if (f.name.equals(".nomedia", ignoreCase = true)) {
          hasNoMedia = true
          break
        }
      }
      if (hasNoMedia) continue

      for (f in files) {
        if (f.isDirectory) {
          if (!f.name.startsWith(".")) {
            queue.add(Pair(f, depth + 1))
          }
        } else if (f.isFile) {
          val ext = f.extension.lowercase()
          if (AUDIO_EXTENSIONS.contains(ext) && f.length() > 0) {
            result.add(f)
          }
        }
      }
    }
    return result
  }

  private fun getUriForPath(path: String): Uri? {
    val context = appContext.reactContext ?: return null
    val cleanPath = if (path.startsWith("file://")) path.substring(7) else path
    val projection = arrayOf(MediaStore.Audio.Media._ID)
    val selection = "${MediaStore.Audio.Media.DATA} = ?"
    val selectionArgs = arrayOf(cleanPath)
    val uri = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
    
    context.contentResolver.query(uri, projection, selection, selectionArgs, null)?.use { cursor ->
      if (cursor.moveToFirst()) {
        val idColumn = cursor.getColumnIndex(MediaStore.Audio.Media._ID)
        if (idColumn >= 0) {
            val id = cursor.getLong(idColumn)
            return ContentUris.withAppendedId(uri, id)
        }
      }
    }
    return null
  }

  private fun updateRingtoneFlags(context: Context, uri: Uri, ringtoneType: Int) {
    try {
      val values = ContentValues().apply {
        when (ringtoneType) {
          RingtoneManager.TYPE_RINGTONE -> put(MediaStore.Audio.Media.IS_RINGTONE, true)
          RingtoneManager.TYPE_NOTIFICATION -> put(MediaStore.Audio.Media.IS_NOTIFICATION, true)
          RingtoneManager.TYPE_ALARM -> put(MediaStore.Audio.Media.IS_ALARM, true)
        }
      }
      context.contentResolver.update(uri, values, null, null)
    } catch (_: Exception) {}
  }

  private fun resolveRingtoneUri(context: Context, filePathOrUri: String, ringtoneType: Int): Uri? {
    if (filePathOrUri.startsWith("content://")) {
      val uri = Uri.parse(filePathOrUri)
      updateRingtoneFlags(context, uri, ringtoneType)
      return uri
    }

    val rawPath = if (filePathOrUri.startsWith("file://")) filePathOrUri.substring(7) else filePathOrUri
    val cleanPath = Uri.decode(rawPath)
    val candidates = listOf(
      cleanPath,
      rawPath,
      cleanPath.replace("%23", "#"),
      cleanPath.replace("#", "%23")
    ).distinct()

    for (candidate in candidates) {
      val existingUri = getUriForPath(candidate)
      if (existingUri != null) {
        updateRingtoneFlags(context, existingUri, ringtoneType)
        return existingUri
      }
    }

    for (candidate in candidates) {
      val file = File(candidate)
      if (file.exists()) {
        var scannedUri: Uri? = null
        val latch = java.util.concurrent.CountDownLatch(1)
        MediaScannerConnection.scanFile(
          context,
          arrayOf(file.absolutePath),
          null
        ) { _, uri ->
          scannedUri = uri
          latch.countDown()
        }
        latch.await(2, java.util.concurrent.TimeUnit.SECONDS)

        if (scannedUri != null) {
          updateRingtoneFlags(context, scannedUri!!, ringtoneType)
          return scannedUri
        }
      }
    }

    for (candidate in candidates) {
      val file = File(candidate)
      if (file.exists()) {
        try {
          val values = ContentValues().apply {
            put(MediaStore.Audio.Media.DATA, file.absolutePath)
            put(MediaStore.Audio.Media.TITLE, file.nameWithoutExtension)
            put(MediaStore.Audio.Media.MIME_TYPE, "audio/*")
            when (ringtoneType) {
              RingtoneManager.TYPE_RINGTONE -> put(MediaStore.Audio.Media.IS_RINGTONE, true)
              RingtoneManager.TYPE_NOTIFICATION -> put(MediaStore.Audio.Media.IS_NOTIFICATION, true)
              RingtoneManager.TYPE_ALARM -> put(MediaStore.Audio.Media.IS_ALARM, true)
            }
          }
          val inserted = context.contentResolver.insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, values)
          if (inserted != null) return inserted
        } catch (_: Exception) {
          // Ignored: ringtone insert fallback
        }
      }
    }

    for (candidate in candidates) {
      val file = File(candidate)
      if (file.exists()) {
        return Uri.fromFile(file)
      }
    }

    return null
  }

  private fun resolveAudioUriInfo(context: Context, uriString: String): Map<String, Any?> {
    val uri = try {
      Uri.parse(uriString)
    } catch (_: Exception) {
      return emptyMap()
    }

    var title: String? = null
    var artist: String? = null
    var album: String? = null
    var durationSec = 0.0
    var resolvedPath: String? = null
    var coverUrl: String? = null
    var albumArtist: String? = null
    var genre: String? = null
    var year: Int? = null
    var trackNumber = 0
    var discNumber = 1
    var lastModified = System.currentTimeMillis()

    if (uri.scheme == "file") {
      resolvedPath = uri.path
    } else if (uri.scheme == "content") {
      try {
        context.contentResolver.query(uri, arrayOf(MediaStore.Audio.Media.DATA), null, null, null)?.use { cursor ->
          val dataIdx = cursor.getColumnIndex(MediaStore.Audio.Media.DATA)
          if (dataIdx >= 0 && cursor.moveToFirst()) {
            val p = cursor.getString(dataIdx)
            if (!p.isNullOrEmpty() && File(p).exists()) {
              resolvedPath = p
            }
          }
        }
      } catch (_: Exception) {
        // Ignored: data column query fallback
      }
    }

    if (resolvedPath != null) {
      val file = File(resolvedPath)
      if (file.exists()) {
        lastModified = file.lastModified()
      }

      val mediaUri = getUriForPath(resolvedPath)
      if (mediaUri != null) {
        try {
          val proj = arrayOf(
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.ALBUM_ID,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.TRACK
          )
          context.contentResolver.query(mediaUri, proj, null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
              val tCol = cursor.getColumnIndex(MediaStore.Audio.Media.TITLE)
              val aCol = cursor.getColumnIndex(MediaStore.Audio.Media.ARTIST)
              val alCol = cursor.getColumnIndex(MediaStore.Audio.Media.ALBUM)
              val durCol = cursor.getColumnIndex(MediaStore.Audio.Media.DURATION)
              val albIdCol = cursor.getColumnIndex(MediaStore.Audio.Media.ALBUM_ID)
              val trkCol = cursor.getColumnIndex(MediaStore.Audio.Media.TRACK)

              if (tCol >= 0) title = cursor.getString(tCol)
              if (aCol >= 0) artist = cursor.getString(aCol)
              if (alCol >= 0) album = cursor.getString(alCol)
              if (durCol >= 0) durationSec = cursor.getLong(durCol) / 1000.0
              if (trkCol >= 0) trackNumber = cursor.getInt(trkCol) % 1000
              if (albIdCol >= 0) {
                val albId = cursor.getLong(albIdCol)
                if (albId > 0) {
                  coverUrl = ContentUris.withAppendedId(Uri.parse("content://media/external/audio/albumart"), albId).toString()
                }
              }
            }
          }
        } catch (_: Exception) {
          // Ignored: MediaStore metadata query fallback
        }
      }
    }

    val mmr = MediaMetadataRetriever()
    try {
      if (resolvedPath != null && File(resolvedPath).exists()) {
        mmr.setDataSource(resolvedPath)
      } else {
        mmr.setDataSource(context, uri)
      }

      if (title.isNullOrBlank()) {
        title = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE)
      }
      if (artist.isNullOrBlank()) {
        artist = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST)
      }
      if (album.isNullOrBlank()) {
        album = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM)
      }
      if (durationSec <= 0.0) {
        val durStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
        val durMs = durStr?.toLongOrNull() ?: 0L
        if (durMs > 0) durationSec = durMs / 1000.0
      }
      if (genre.isNullOrBlank()) {
        genre = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_GENRE)
      }
      if (albumArtist.isNullOrBlank()) {
        albumArtist = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST)
      }
      if (year == null) {
        val yearStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_YEAR)
        year = yearStr?.toIntOrNull()
      }
      if (trackNumber == 0) {
        val trkStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_CD_TRACK_NUMBER)
        if (trkStr != null) {
          trackNumber = trkStr.split("/")[0].toIntOrNull() ?: 0
        }
      }

      if (coverUrl.isNullOrBlank()) {
        val picture = mmr.embeddedPicture
        if (picture != null && picture.isNotEmpty()) {
          try {
            val cacheDir = File(context.cacheDir, "external_covers")
            if (!cacheDir.exists()) cacheDir.mkdirs()
            val hash = (resolvedPath ?: uriString).hashCode().toString()
            val coverFile = File(cacheDir, "cover_$hash.jpg")
            coverFile.writeBytes(picture)
            coverUrl = Uri.fromFile(coverFile).toString()
          } catch (_: Exception) {
            // Ignored: embedded picture cache write fallback
          }
        }
      }
    } catch (e: Exception) {
      Log.w("NativeAudioScanner", "MediaMetadataRetriever could not read uri: ${e.message}")
    } finally {
      try {
        mmr.release()
      } catch (_: Exception) {
        // Ignored: MediaMetadataRetriever release fallback
      }
    }

    var displayName: String? = null
    var fileSize: Long = 0L
    if (uri.scheme == "content") {
      try {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
          val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
          if (cursor.moveToFirst()) {
            if (nameIdx >= 0) displayName = cursor.getString(nameIdx)
            if (sizeIdx >= 0) fileSize = cursor.getLong(sizeIdx)
          }
        }
      } catch (_: Exception) {
        // Ignored: openable columns query fallback
      }
    }
    if (fileSize <= 0L && resolvedPath != null) {
      val f = File(resolvedPath)
      if (f.exists()) fileSize = f.length()
    }
    if (displayName.isNullOrBlank() && resolvedPath != null) {
      displayName = File(resolvedPath).name
    }
    if (displayName.isNullOrBlank()) {
      displayName = uri.lastPathSegment
    }

    if (title.isNullOrBlank()) {
      title = displayName?.substringBeforeLast('.') ?: "Audio"
    }
    if (artist.isNullOrBlank()) {
      artist = "Artista desconocido"
    }
    if (album.isNullOrBlank()) {
      album = "Álbum desconocido"
    }

    val finalFileUrl = if (resolvedPath != null) "file://${resolvedPath.replace("#", "%23")}" else uriString

    return mapOf(
      "fileUrl" to finalFileUrl,
      "resolvedPath" to (resolvedPath ?: ""),
      "originalUri" to uriString,
      "title" to title,
      "artist" to artist,
      "album" to album,
      "albumArtist" to albumArtist,
      "duration" to durationSec,
      "coverUrl" to coverUrl,
      "genre" to genre,
      "year" to year,
      "trackNumber" to trackNumber,
      "discNumber" to discNumber,
      "lastModified" to lastModified,
      "size" to fileSize
    )
  }

  private fun tryWriteMetadata(
    filePath: String,
    title: String?,
    artist: String?,
    album: String?,
    year: Int?,
    trackNumber: Int?,
    genre: String?,
    coverArtPath: String?,
    albumArtist: String? = null,
    discNumber: Int? = null
  ): Boolean {
    val path = if (filePath.startsWith("file://")) filePath.substring(7) else filePath
    val file = File(path)
    if (!file.exists()) throw Exception("Archivo no encontrado: $path")

    val context = appContext.reactContext ?: throw Exception("React context no disponible")
    
    // Copy to temporary file in cache to edit safely
    val extension = file.extension
    val tempFile = File(context.cacheDir, "temp_tag_edit_${System.currentTimeMillis()}.$extension")
    if (tempFile.exists()) tempFile.delete()
    file.copyTo(tempFile, overwrite = true)

    try {
      val audioFile = AudioFileIO.read(tempFile)
      var tag = audioFile.tag
      if (tag == null) {
        tag = audioFile.createDefaultTag()
        audioFile.tag = tag
      }

      if (title != null) tag.setField(FieldKey.TITLE, title)
      if (artist != null) tag.setField(FieldKey.ARTIST, artist)
      if (album != null) tag.setField(FieldKey.ALBUM, album)
      if (year != null) tag.setField(FieldKey.YEAR, year.toString())
      if (trackNumber != null) tag.setField(FieldKey.TRACK, trackNumber.toString())
      if (genre != null) tag.setField(FieldKey.GENRE, genre)
      if (albumArtist != null) {
        if (albumArtist.isEmpty()) {
          tag.deleteField(FieldKey.ALBUM_ARTIST)
        } else {
          tag.setField(FieldKey.ALBUM_ARTIST, albumArtist)
        }
      }
      if (discNumber != null) {
        if (discNumber == 0) {
          tag.deleteField(FieldKey.DISC_NO)
        } else {
          tag.setField(FieldKey.DISC_NO, discNumber.toString())
        }
      }

      if (coverArtPath != null) {
        if (coverArtPath.isEmpty()) {
          tag.deleteArtworkField()
        } else {
          val cleanCoverPath = if (coverArtPath.startsWith("file://")) coverArtPath.substring(7) else coverArtPath
          val coverFile = File(cleanCoverPath)
          if (coverFile.exists()) {
            val ext = coverFile.extension.lowercase()
            val mimeType = if (ext == "png") "image/png" else "image/jpeg"
            
            if (tag is org.jaudiotagger.tag.flac.FlacTag) {
              val options = android.graphics.BitmapFactory.Options().apply {
                inJustDecodeBounds = true
              }
              android.graphics.BitmapFactory.decodeFile(coverFile.absolutePath, options)
              val width = if (options.outWidth > 0) options.outWidth else 0
              val height = if (options.outHeight > 0) options.outHeight else 0
              val finalMimeType = options.outMimeType ?: mimeType
              
              val artworkField = org.jaudiotagger.audio.flac.metadatablock.MetadataBlockDataPicture(
                coverFile.readBytes(),
                3, // pictureType (Front Cover)
                finalMimeType,
                "", // description
                width,
                height,
                24, // depth
                0   // colorCount
              )
              tag.deleteArtworkField()
              tag.setField(artworkField)
            } else {
              val artwork = AndroidArtwork()
              artwork.binaryData = coverFile.readBytes()
              artwork.mimeType = mimeType
              artwork.pictureType = 3
              tag.deleteArtworkField()
              tag.setField(artwork)
            }
          }
        }
      }

      audioFile.commit()

      // Copy back to original file path (using ContentResolver first if available)
      val mediaUri = getUriForPath(file.absolutePath)
      if (mediaUri != null) {
        val outputStream = context.contentResolver.openOutputStream(mediaUri, "rwt")
          ?: throw java.io.IOException("Failed to open output stream for MediaStore URI: $mediaUri")
        outputStream.use { out ->
          tempFile.inputStream().use { input ->
            input.copyTo(out)
          }
        }
      } else {
        java.io.FileOutputStream(file).use { out ->
          tempFile.inputStream().use { input ->
            input.copyTo(out)
          }
        }
      }
      tempFile.delete()

      return true
    } catch (e: Exception) {
      if (tempFile.exists()) tempFile.delete()
      throw e
    }
  }

  private fun executeBatchWrite(promise: Promise) {
    val batchList = pendingBatchList
    if (batchList == null) {
      promise.resolve(true)
      clearPending()
      return
    }

    val context = appContext.reactContext
    if (context == null) {
      promise.reject("ERR_CONTEXT", "React context is null", null)
      clearPending()
      return
    }

    for (i in pendingBatchIndex until batchList.size) {
      if (isBatchCancelled) {
        clearPending()
        promise.reject("ERR_CANCELLED", "Batch write was cancelled by user", null)
        return
      }

      val item = batchList[i]
      val filePath = item["filePath"] as? String ?: continue
      @Suppress("UNCHECKED_CAST")
      val metadata = item["metadata"] as? Map<String, Any?> ?: continue

      val title = metadata["title"] as? String
      val artist = metadata["artist"] as? String
      val album = metadata["album"] as? String
      val year = (metadata["year"] as? Number)?.toInt()
      val trackNumber = (metadata["trackNumber"] as? Number)?.toInt()
      val genre = metadata["genre"] as? String
      val coverArtPath = metadata["coverArtPath"] as? String
      val albumArtist = metadata["albumArtist"] as? String
      val discNumber = (metadata["discNumber"] as? Number)?.toInt()

      try {
        tryWriteMetadata(
          filePath,
          title,
          artist,
          album,
          year,
          trackNumber,
          genre,
          coverArtPath,
          albumArtist,
          discNumber
        )
      } catch (e: SecurityException) {
        pendingBatchIndex = i
        pendingPromise = promise
        handleSecurityException(e, filePath, title, artist, album, year, trackNumber, genre, coverArtPath, albumArtist, discNumber, promise)
        return
      } catch (e: java.io.IOException) {
        val cause = e.cause
        if (cause is SecurityException) {
          pendingBatchIndex = i
          pendingPromise = promise
          handleSecurityException(cause, filePath, title, artist, album, year, trackNumber, genre, coverArtPath, albumArtist, discNumber, promise)
          return
        } else {
          promise.reject("ERR_WRITE_FAILED", "IOException writing batch at index $i: ${e.message}", e)
          clearPending()
          return
        }
      } catch (e: Exception) {
        promise.reject("ERR_WRITE_FAILED", "Failed writing batch at index $i: ${e.message}", e)
        clearPending()
        return
      }
    }

    promise.resolve(true)
    clearPending()
  }

  private fun handleSecurityException(
    e: SecurityException,
    filePath: String,
    title: String?,
    artist: String?,
    album: String?,
    year: Int?,
    trackNumber: Int?,
    genre: String?,
    coverArtPath: String?,
    albumArtist: String?,
    discNumber: Int?,
    promise: Promise
  ) {
    val context = appContext.reactContext ?: run {
      promise.reject("ERR_CONTEXT", "React context is null", e)
      return
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val recoverableSecurityException = e as? RecoverableSecurityException

      val urisToRequest = mutableListOf<Uri>()
      val batchList = pendingBatchList
      if (batchList != null) {
        for (idx in pendingBatchIndex until batchList.size) {
          val item = batchList[idx]
          val path = item["filePath"] as? String ?: continue
          val uri = getUriForPath(path)
          if (uri != null) {
            urisToRequest.add(uri)
          }
        }
      } else {
        val uri = getUriForPath(filePath)
        if (uri != null) {
          urisToRequest.add(uri)
        }
      }

      if (urisToRequest.isNotEmpty()) {
        val pendingIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          MediaStore.createWriteRequest(context.contentResolver, urisToRequest)
        } else if (recoverableSecurityException != null) {
          recoverableSecurityException.userAction.actionIntent
        } else {
          null
        }

        if (pendingIntent != null) {
          pendingPromise = promise
          pendingFilePath = filePath
          pendingTitle = title
          pendingArtist = artist
          pendingAlbum = album
          pendingYear = year
          pendingTrackNumber = trackNumber
          pendingGenre = genre
          pendingCoverArtPath = coverArtPath
          pendingAlbumArtist = albumArtist
          pendingDiscNumber = discNumber

          val currentActivity = appContext.currentActivity
          if (currentActivity != null) {
            currentActivity.startIntentSenderForResult(
              pendingIntent.intentSender,
              REQUEST_CODE_WRITE,
              null, 0, 0, 0
            )
          } else {
            promise.reject("ERR_NO_ACTIVITY", "No active activity to request permission", null)
          }
        } else {
          promise.reject("ERR_PERMISSION_FAILED", "Failed to create write request: ${e.message}", e)
        }
      } else {
        promise.reject("ERR_URI_NOT_FOUND", "Could not find MediaStore URI for $filePath: ${e.message}", e)
      }
    } else {
      promise.reject("ERR_WRITE_FAILED", "Security exception writing tags: ${e.message}", e)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("NativeAudioScanner")

    Events("onAudioFileOpened", "onMusicZipImportProgress")

    AsyncFunction("getOpenedFileInfo") { value: String ->
      val context = appContext.reactContext ?: throw IllegalStateException("No React context")
      MusicZipImporter(context).openedFileInfo(value)
    }

    AsyncFunction("importMusicZip") { value: String, name: String ->
      val context = appContext.reactContext ?: throw IllegalStateException("No React context")
      MusicZipImporter(context).importZip(value, name) { completed, total, folder ->
        sendEvent("onMusicZipImportProgress", mapOf("completed" to completed, "total" to total, "folder" to folder))
      }
    }

    OnNewIntent { intent ->
      if (Intent.ACTION_VIEW == intent.action && intent.data != null) {
        val uriStr = intent.data.toString()
        sendEvent("onAudioFileOpened", mapOf("uri" to uriStr))
      }
    }

    Function("getLaunchAudioUri") {
      val activity = appContext.currentActivity ?: return@Function null
      val intent = activity.intent ?: return@Function null
      if (Intent.ACTION_VIEW == intent.action && intent.data != null) {
        return@Function intent.data.toString()
      }
      return@Function null
    }

    Function("clearLaunchAudioUri") {
      val activity = appContext.currentActivity ?: return@Function false
      val intent = activity.intent
      if (intent != null && Intent.ACTION_VIEW == intent.action) {
        intent.action = null
        intent.data = null
      }
      return@Function true
    }

    AsyncFunction("resolveAudioUriInfo") { uriString: String ->
      val context = appContext.reactContext ?: return@AsyncFunction emptyMap<String, Any?>()
      return@AsyncFunction resolveAudioUriInfo(context, uriString)
    }

    Function("canWriteSettings") {
      val context = appContext.reactContext ?: return@Function false
      return@Function if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        Settings.System.canWrite(context)
      } else {
        true
      }
    }

    Function("openWriteSettingsPermission") {
      val context = appContext.reactContext ?: return@Function false
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        val intent = Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS).apply {
          data = Uri.parse("package:" + context.packageName)
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        true
      } else {
        true
      }
    }

    AsyncFunction("setRingtone") { filePathOrUri: String, ringtoneType: Int ->
      val context = appContext.reactContext ?: return@AsyncFunction mapOf(
        "success" to false,
        "error" to "NO_CONTEXT"
      )

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.System.canWrite(context)) {
        return@AsyncFunction mapOf(
          "success" to false,
          "error" to "PERMISSION_DENIED"
        )
      }

      try {
        val targetUri = resolveRingtoneUri(context, filePathOrUri, ringtoneType)
          ?: return@AsyncFunction mapOf(
            "success" to false,
            "error" to "URI_NOT_FOUND"
          )

        RingtoneManager.setActualDefaultRingtoneUri(context, ringtoneType, targetUri)

        mapOf("success" to true)
      } catch (e: Exception) {
        Log.e("NativeAudioScanner", "Error setting ringtone: ${e.message}", e)
        mapOf(
          "success" to false,
          "error" to (e.message ?: "UNKNOWN_ERROR")
        )
      }
    }

    AsyncFunction("updateWidget") { title: String, artist: String, coverUri: String?, isPlaying: Boolean ->
      val context = appContext.reactContext ?: return@AsyncFunction
      
      // Update 4x1 widget
      val intent4x1 = Intent("com.pescalerag.mmplayer.ACTION_UPDATE_STATE").apply {
          setClassName(context.packageName, "expo.modules.nativeaudioscanner.WidgetProvider")
          putExtra("title", title)
          putExtra("artist", artist)
          putExtra("coverUri", coverUri)
          putExtra("isPlaying", isPlaying)
      }
      context.sendBroadcast(intent4x1)

      // Update 2x2 widget
      val intent2x2 = Intent("com.pescalerag.mmplayer.ACTION_UPDATE_STATE").apply {
          setClassName(context.packageName, "expo.modules.nativeaudioscanner.WidgetProviderSmall")
          putExtra("title", title)
          putExtra("artist", artist)
          putExtra("coverUri", coverUri)
          putExtra("isPlaying", isPlaying)
      }
      context.sendBroadcast(intent2x2)
    }

    AsyncFunction("getStorageStats") {
      try {
        val path = Environment.getDataDirectory().path
        val stat = StatFs(path)
        val blockSize = stat.blockSizeLong
        val totalBlocks = stat.blockCountLong
        val availableBlocks = stat.availableBlocksLong

        val totalBytes = totalBlocks * blockSize
        val freeBytes = availableBlocks * blockSize
        val usedBytes = totalBytes - freeBytes

        mapOf(
          "totalBytes" to totalBytes,
          "freeBytes" to freeBytes,
          "usedBytes" to usedBytes
        )
      } catch (e: Exception) {
        mapOf(
          "totalBytes" to 0L,
          "freeBytes" to 0L,
          "usedBytes" to 0L
        )
      }
    }

    AsyncFunction("getAudioFiles") { scanReplayGain: Boolean ->
      val shouldScanReplay = scanReplayGain
      val context = appContext.reactContext ?: return@AsyncFunction emptyList<Map<String, Any?>>()
      
      try {
        val audioList = mutableListOf<Map<String, Any?>>()
        val validAlbumArts = mutableMapOf<Long, String?>()
        val stalePaths = mutableListOf<String>()
        val replayCachePreferences = if (shouldScanReplay) {
          context.getSharedPreferences("replay_gain_scan_cache", Context.MODE_PRIVATE)
        } else null
        val pendingReplayCache = mutableMapOf<String, String>()
        val replayCache = ReplayGainScanCache(
          get = { path -> pendingReplayCache[path] ?: replayCachePreferences?.getString(path, null) },
          put = { path, value -> pendingReplayCache[path] = value }
        )
        
        val supportsAlbumArtist = android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R
        val supportsGenre = android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R
        val uri: Uri = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
        
        val projection = mutableListOf(
          MediaStore.Audio.Media._ID,
          MediaStore.Audio.Media.DATA,
          MediaStore.Audio.Media.TITLE,
          MediaStore.Audio.Media.ARTIST,
          MediaStore.Audio.Media.ALBUM,
          MediaStore.Audio.Media.ALBUM_ID,
          MediaStore.Audio.Media.DURATION,
          MediaStore.Audio.Media.TRACK,
          "date_modified"
        )
        if (supportsAlbumArtist) {
          projection.add("album_artist")
        }
        if (supportsGenre) {
          projection.add(MediaStore.Audio.Media.GENRE)
        }
        
        val selection = "(${MediaStore.Audio.Media.IS_MUSIC} != 0 OR ${MediaStore.Audio.Media.IS_MUSIC} IS NULL) " +
          "AND (${MediaStore.Audio.Media.IS_NOTIFICATION} == 0 OR ${MediaStore.Audio.Media.IS_NOTIFICATION} IS NULL) " +
          "AND (${MediaStore.Audio.Media.IS_RINGTONE} == 0 OR ${MediaStore.Audio.Media.IS_RINGTONE} IS NULL) " +
          "AND (${MediaStore.Audio.Media.IS_ALARM} == 0 OR ${MediaStore.Audio.Media.IS_ALARM} IS NULL)"
        
        val genreMap = mutableMapOf<Long, String>()
        if (!supportsGenre) {
          try {
            val genresUri = MediaStore.Audio.Genres.EXTERNAL_CONTENT_URI
            val genresProjection = arrayOf(MediaStore.Audio.Genres._ID, MediaStore.Audio.Genres.NAME)
            context.contentResolver.query(genresUri, genresProjection, null, null, null)?.use { gCursor ->
              val gIdCol = gCursor.getColumnIndex(MediaStore.Audio.Genres._ID)
              val gNameCol = gCursor.getColumnIndex(MediaStore.Audio.Genres.NAME)
              while (gCursor.moveToNext()) {
                val gId = gCursor.getLong(gIdCol)
                val gName = gCursor.getString(gNameCol) ?: continue
                val membersUri = MediaStore.Audio.Genres.Members.getContentUri("external", gId)
                context.contentResolver.query(membersUri, arrayOf(MediaStore.Audio.Genres.Members.AUDIO_ID), null, null, null)?.use { mCursor ->
                  val aIdCol = mCursor.getColumnIndex(MediaStore.Audio.Genres.Members.AUDIO_ID)
                  while (mCursor.moveToNext()) {
                    val audioId = mCursor.getLong(aIdCol)
                    if (!genreMap.containsKey(audioId)) {
                      genreMap[audioId] = gName
                    }
                  }
                }
              }
            }
          } catch (e: Exception) {
            // Ignored on older devices
          }
        }

        context.contentResolver.query(
          uri,
          projection.toTypedArray(),
          selection,
          null,
          "${MediaStore.Audio.Media.TITLE} ASC"
        )?.use { cursor ->
          val idColumn = cursor.getColumnIndex(MediaStore.Audio.Media._ID)
          val dataColumn = cursor.getColumnIndex(MediaStore.Audio.Media.DATA)
          val titleColumn = cursor.getColumnIndex(MediaStore.Audio.Media.TITLE)
          val artistColumn = cursor.getColumnIndex(MediaStore.Audio.Media.ARTIST)
          val albumColumn = cursor.getColumnIndex(MediaStore.Audio.Media.ALBUM)
          val albumIdColumn = cursor.getColumnIndex(MediaStore.Audio.Media.ALBUM_ID)
          val durationColumn = cursor.getColumnIndex(MediaStore.Audio.Media.DURATION)
          val trackColumn = cursor.getColumnIndex(MediaStore.Audio.Media.TRACK)
          val dateModifiedColumn = cursor.getColumnIndex("date_modified")
          val albumArtistColumn = if (supportsAlbumArtist) cursor.getColumnIndex("album_artist") else -1
          val genreColumn = if (supportsGenre) cursor.getColumnIndex(MediaStore.Audio.Media.GENRE) else -1
          val yearColumn = cursor.getColumnIndex("year")

          val sArtworkUri = Uri.parse("content://media/external/audio/albumart")

          while (cursor.moveToNext()) {
            if (idColumn < 0 || dataColumn < 0) continue

            val id = cursor.getLong(idColumn)
            val data = cursor.getString(dataColumn) ?: continue

            val file = File(data)
            if (!file.exists()) {
              val decodedExists = try {
                val decoded = java.net.URLDecoder.decode(data, "UTF-8")
                File(decoded).exists()
              } catch (_: Exception) {
                false
              }
              if (!decodedExists) {
                stalePaths.add(data)
                continue
              }
            }
            
            val title = if (titleColumn >= 0) cursor.getString(titleColumn) ?: "Unknown Title" else "Unknown Title"
            val artist = if (artistColumn >= 0) cursor.getString(artistColumn) ?: "Unknown Artist" else "Unknown Artist"
            val album = if (albumColumn >= 0) cursor.getString(albumColumn) ?: "Unknown Album" else "Unknown Album"
            val albumId = if (albumIdColumn >= 0) cursor.getLong(albumIdColumn) else 0L
            val durationMs = if (durationColumn >= 0) cursor.getLong(durationColumn) else 0L
            val trackVal = if (trackColumn >= 0) cursor.getInt(trackColumn) else 0
            val year = if (yearColumn >= 0) cursor.getInt(yearColumn) else 0
            val dateModifiedSec = if (dateModifiedColumn >= 0) cursor.getLong(dateModifiedColumn) else 0L
            val albumArtist = if (albumArtistColumn >= 0) cursor.getString(albumArtistColumn) else null
            val rawGenre = if (genreColumn >= 0) cursor.getString(genreColumn) else null
            val genre = if (!rawGenre.isNullOrBlank()) rawGenre else genreMap[id]
            
            var finalCoverUrl = validAlbumArts[albumId]
            if (!validAlbumArts.containsKey(albumId)) {
                finalCoverUrl = ContentUris.withAppendedId(sArtworkUri, albumId).toString()
                validAlbumArts[albumId] = finalCoverUrl
            }
            
            val replayTags = if (shouldScanReplay) replayCache.read(file) else null
            val replayGain: Double? = replayTags?.gain
            val replayPeak: Double? = replayTags?.peak
            
            val fileMap = mapOf(
              "id" to id.toString(),
              "uri" to "file://$data",
              "filename" to data.substringAfterLast('/'),
              "title" to title,
              "artist" to artist,
              "album" to album,
              "albumId" to albumId.toString(),
              "coverUrl" to finalCoverUrl,
              "duration" to (durationMs / 1000.0),
              "trackNumber" to (trackVal % 1000),
              "discNumber" to if (trackVal >= 1000) (trackVal / 1000) else 1,
              "year" to if (year > 0) year else null,
              "albumArtist" to albumArtist,
              "genre" to genre,
              "lastModified" to (dateModifiedSec * 1000),
              "replayGain" to replayGain,
              "replayPeak" to replayPeak
            )
            audioList.add(fileMap)
          }
        }

        if (stalePaths.isNotEmpty()) {
          try {
            MediaScannerConnection.scanFile(context, stalePaths.toTypedArray(), null, null)
          } catch (e: Exception) {
            Log.w("NativeAudioScanner", "Failed to trigger rescan for stale paths: ${e.message}")
          }
        }

        if (pendingReplayCache.isNotEmpty()) {
          replayCachePreferences?.edit()?.apply {
            pendingReplayCache.forEach { (path, value) -> putString(path, value) }
          }?.apply()
        }
        
        return@AsyncFunction audioList
      } catch (e: Exception) {
        throw Exception("Error scanning MediaStore: ${e.message}", e)
      }
    }

    AsyncFunction("getReplayGainMetadata") { uri: String ->
      val path = if (uri.startsWith("file://")) Uri.parse(uri).path ?: uri else uri
      val tags = ReplayGainReader.readTags(path)
      mapOf("gain" to tags.gain, "peak" to tags.peak)
    }

    AsyncFunction("getReplayGain") { uri: String ->
      val path = if (uri.startsWith("file://")) uri.substring(7) else uri
      ReplayGainReader.readReplayGain(path)
    }

    AsyncFunction("readFileChunk") { filePath: String, offset: Double, length: Double ->
      val path = if (filePath.startsWith("file://")) filePath.substring(7) else filePath
      val byteOffset = offset.toLong()
      val byteLength = length.toInt()

      val file = File(path)
      if (!file.exists()) throw Exception("File not found: $path")

      val remaining = (file.length() - byteOffset).coerceAtLeast(0L)
      val actualLength = minOf(byteLength.toLong(), remaining).toInt()
      if (actualLength <= 0) return@AsyncFunction ""

      val buffer = ByteArray(actualLength)
      RandomAccessFile(file, "r").use { raf ->
        raf.seek(byteOffset)
        raf.readFully(buffer)
      }

      Base64.encodeToString(buffer, Base64.NO_WRAP)
    }

    AsyncFunction("readMetadata") { filePath: String, includeArtwork: Boolean? ->
      val path = if (filePath.startsWith("file://")) filePath.substring(7) else filePath
      val file = File(path)
      if (!file.exists()) throw Exception("Archivo no encontrado: $path")

      try {
        val (tag, header) = if (includeArtwork == true && file.extension.equals("flac", ignoreCase = true)) {
          // A Drive import supplies only FLAC metadata blocks, which can be shorter than a full audio file.
          RandomAccessFile(file, "r").use { input ->
            val info = FlacInfoReader().read(input)
            input.seek(0)
            FlacTagReader().read(input) to info
          }
        } else {
          val audioFile = AudioFileIO.read(file)
          audioFile.tag to audioFile.audioHeader
        }
        val title = tag?.getFirst(FieldKey.TITLE) ?: ""
        val artist = tag?.getFirst(FieldKey.ARTIST) ?: ""
        val album = tag?.getFirst(FieldKey.ALBUM) ?: ""
        val year = tag?.getFirst(FieldKey.YEAR) ?: ""
        val track = tag?.getFirst(FieldKey.TRACK) ?: ""
        val genre = tag?.getFirst(FieldKey.GENRE) ?: ""
        val albumArtist = tag?.getFirst(FieldKey.ALBUM_ARTIST) ?: ""
        val discNumber = tag?.getFirst(FieldKey.DISC_NO) ?: ""

        val result = mutableMapOf<String, Any>(
          "title" to title,
          "artist" to artist,
          "album" to album,
          "year" to year,
          "trackNumber" to track,
          "genre" to genre,
          "albumArtist" to albumArtist,
          "discNumber" to discNumber
        )
        if (includeArtwork == true) {
          result["duration"] = header.trackLength
          val artwork = tag?.firstArtwork
          val type = artwork?.mimeType
          val data = artwork?.binaryData
          if (type in listOf("image/jpeg", "image/png", "image/webp") && data != null && data.isNotEmpty() && data.size <= 2 * 1024 * 1024) {
            val hash = java.security.MessageDigest.getInstance("SHA-256")
            hash.update(type!!.toByteArray(Charsets.UTF_8))
            result["cloudCover"] = mapOf(
              "id" to hash.digest(data).joinToString("") { "%02x".format(it) },
              "type" to type,
              "base64" to Base64.encodeToString(data, Base64.NO_WRAP)
            )
          }
        }
        result
      } catch (e: Exception) {
        mapOf(
          "title" to "",
          "artist" to "",
          "album" to "",
          "year" to "",
          "trackNumber" to "",
          "genre" to "",
          "albumArtist" to "",
          "discNumber" to ""
        )
      }
    }

    AsyncFunction("updateMetadata") { filePath: String, metadata: Map<String, Any?>, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("ERR_CONTEXT", "React context is null", null)
        return@AsyncFunction
      }

      val title = metadata["title"] as? String
      val artist = metadata["artist"] as? String
      val album = metadata["album"] as? String
      val year = (metadata["year"] as? Number)?.toInt()
      val trackNumber = (metadata["trackNumber"] as? Number)?.toInt()
      val genre = metadata["genre"] as? String
      val coverArtPath = metadata["coverArtPath"] as? String
      val albumArtist = metadata["albumArtist"] as? String
      val discNumber = (metadata["discNumber"] as? Number)?.toInt()

      try {
        val success = tryWriteMetadata(filePath, title, artist, album, year, trackNumber, genre, coverArtPath, albumArtist, discNumber)
        promise.resolve(success)
      } catch (e: SecurityException) {
        handleSecurityException(e, filePath, title, artist, album, year, trackNumber, genre, coverArtPath, albumArtist, discNumber, promise)
      } catch (e: java.io.IOException) {
        val cause = e.cause
        if (cause is SecurityException) {
          handleSecurityException(cause, filePath, title, artist, album, year, trackNumber, genre, coverArtPath, albumArtist, discNumber, promise)
        } else {
          val sw = java.io.StringWriter()
          e.printStackTrace(java.io.PrintWriter(sw))
          promise.reject("ERR_WRITE_FAILED", "IOException: ${e.javaClass.name} - ${e.message}\n$sw", e)
        }
      } catch (e: Exception) {
        val sw = java.io.StringWriter()
        e.printStackTrace(java.io.PrintWriter(sw))
        promise.reject("ERR_WRITE_FAILED", "Failed to write tags: ${e.javaClass.name} - ${e.message}\n$sw", e)
      }
    }

    AsyncFunction("updateMetadataBatch") { metadataListJson: String, promise: Promise ->
      try {
        val jsonArray = org.json.JSONArray(metadataListJson)
        val list = mutableListOf<Map<String, Any?>>()
        for (i in 0 until jsonArray.length()) {
          val itemObj = jsonArray.getJSONObject(i)
          val filePath = itemObj.getString("filePath")
          val metadataObj = itemObj.getJSONObject("metadata")
          
          val metadataMap = mutableMapOf<String, Any?>()
          val keys = metadataObj.keys()
          while (keys.hasNext()) {
            val key = keys.next()
            if (metadataObj.isNull(key)) {
              metadataMap[key] = null
            } else {
              val value = metadataObj.get(key)
              metadataMap[key] = value
            }
          }
          
          list.add(mapOf(
            "filePath" to filePath,
            "metadata" to metadataMap
          ))
        }
        pendingBatchList = list
        pendingBatchIndex = 0
        executeBatchWrite(promise)
      } catch (e: Exception) {
        promise.reject("ERR_JSON_PARSE", "Failed to parse batch JSON: ${e.message}", e)
      }
    }

    AsyncFunction("cancelUpdateMetadataBatch") {
      isBatchCancelled = true
    }

    AsyncFunction("scanMultipleFiles") { filePaths: List<String>, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("ERR_CONTEXT", "React context is null", null)
        return@AsyncFunction
      }

      val cleanPaths = filePaths.map { path ->
        if (path.startsWith("file://")) path.substring(7) else path
      }.filter { File(it).exists() }.toTypedArray()

      if (cleanPaths.isEmpty()) {
        promise.resolve(true)
        return@AsyncFunction
      }

      val remaining = java.util.concurrent.atomic.AtomicInteger(cleanPaths.size)
      var isResolved = false

      val handler = android.os.Handler(android.os.Looper.getMainLooper())
      val timeoutRunnable = Runnable {
        if (!isResolved) {
          isResolved = true
          promise.resolve(true)
        }
      }
      // Timeout de seguridad de 10 segundos
      handler.postDelayed(timeoutRunnable, 10000)

      try {
        MediaScannerConnection.scanFile(context, cleanPaths, null) { path, uri ->
          if (remaining.decrementAndGet() <= 0 && !isResolved) {
            isResolved = true
            handler.removeCallbacks(timeoutRunnable)
            promise.resolve(true)
          }
        }
      } catch (e: Exception) {
        handler.removeCallbacks(timeoutRunnable)
        promise.reject("ERR_SCAN_FAILED", "Failed to scan files: ${e.message}", e)
      }
    }

    AsyncFunction("checkFilesExistOnDisk") { filePaths: List<String> ->
      filePaths.map { rawPath ->
        val cleanPath = if (rawPath.startsWith("file://")) rawPath.substring(7) else rawPath
        try {
          val decoded = try {
            java.net.URLDecoder.decode(cleanPath, "UTF-8")
          } catch (_: Exception) {
            cleanPath
          }
          File(cleanPath).exists() || File(decoded).exists()
        } catch (_: Exception) {
          false
        }
      }
    }

    AsyncFunction("findAndScanUnindexedAudioFiles") { knownUris: List<String>, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("ERR_CONTEXT", "React context is null", null)
        return@AsyncFunction
      }

      Thread {
        try {
          val knownPaths = HashSet<String>(knownUris.size * 2)
          for (uri in knownUris) {
            val path = if (uri.startsWith("file://")) uri.substring(7) else uri
            knownPaths.add(path)
            try {
              val decoded = java.net.URLDecoder.decode(path, "UTF-8")
              knownPaths.add(decoded)
            } catch (_: Exception) {}
          }

          val roots = getStorageRoots(context)
          val allAudioFiles = mutableListOf<File>()
          for (root in roots) {
            allAudioFiles.addAll(collectAudioFilesFromDisk(root))
          }

          val unindexedPaths = mutableListOf<String>()
          for (file in allAudioFiles) {
            val absPath = file.absolutePath
            if (!knownPaths.contains(absPath)) {
              unindexedPaths.add(absPath)
            }
          }

          if (unindexedPaths.isEmpty()) {
            promise.resolve(emptyList<String>())
            return@Thread
          }

          val totalToScan = unindexedPaths.size
          val remaining = java.util.concurrent.atomic.AtomicInteger(totalToScan)
          var isResolved = false

          val handler = android.os.Handler(android.os.Looper.getMainLooper())
          val timeoutMs = Math.max(30000L, totalToScan * 150L)
          val timeoutRunnable = Runnable {
            if (!isResolved) {
              isResolved = true
              Log.w("NativeAudioScanner", "findAndScanUnindexedAudioFiles timed out after ${timeoutMs}ms, remaining: ${remaining.get()}/$totalToScan")
              val result = unindexedPaths.map { "file://$it" }
              promise.resolve(result)
            }
          }
          handler.postDelayed(timeoutRunnable, timeoutMs)

          MediaScannerConnection.scanFile(context, unindexedPaths.toTypedArray(), null) { path, uri ->
            val left = remaining.decrementAndGet()
            if (left <= 0 && !isResolved) {
              isResolved = true
              handler.removeCallbacks(timeoutRunnable)
              Log.d("NativeAudioScanner", "findAndScanUnindexedAudioFiles finished scanning all $totalToScan files")
              val result = unindexedPaths.map { "file://$it" }
              promise.resolve(result)
            }
          }
        } catch (e: Exception) {
          Log.e("NativeAudioScanner", "Error in findAndScanUnindexedAudioFiles: ${e.message}", e)
          promise.reject("ERR_DISK_SCAN", "Error scanning disk: ${e.message}", e)
        }
      }.start()
    }

    AsyncFunction("requestWritePermission") { filePaths: List<String>, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("ERR_CONTEXT", "React context is null", null)
        return@AsyncFunction
      }

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val uris = filePaths.mapNotNull { getUriForPath(it) }
        if (uris.isNotEmpty()) {
          pendingPromise = promise
          pendingFilePath = null
          pendingTitle = null
          pendingArtist = null
          pendingAlbum = null
          pendingYear = null
          pendingTrackNumber = null
          pendingGenre = null
          pendingCoverArtPath = null
          pendingAlbumArtist = null
          pendingDiscNumber = null
          pendingBatchList = null
          pendingBatchIndex = 0

          val pendingIntent = MediaStore.createWriteRequest(context.contentResolver, uris)
          val currentActivity = appContext.currentActivity
          if (currentActivity != null) {
            currentActivity.startIntentSenderForResult(
              pendingIntent.intentSender,
              REQUEST_CODE_WRITE,
              null, 0, 0, 0
            )
          } else {
            promise.reject("ERR_NO_ACTIVITY", "No active activity to request permission", null)
          }
        } else {
          promise.resolve(true)
        }
      } else {
        promise.resolve(true)
      }
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode == REQUEST_CODE_WRITE) {
        val promise = pendingPromise
        val filePath = pendingFilePath
        if (promise == null) {
          clearPending()
          return@OnActivityResult
        }

        if (filePath == null) {
          if (payload.resultCode == Activity.RESULT_OK) {
            promise.resolve(true)
          } else {
            promise.reject("ERR_PERMISSION_DENIED", "Write permission was denied by user", null)
          }
          clearPending()
          return@OnActivityResult
        }

        if (payload.resultCode == Activity.RESULT_OK) {
          try {
            val success = tryWriteMetadata(
              filePath,
              pendingTitle,
              pendingArtist,
              pendingAlbum,
              pendingYear,
              pendingTrackNumber,
              pendingGenre,
              pendingCoverArtPath,
              pendingAlbumArtist,
              pendingDiscNumber
            )
            val batchList = pendingBatchList
            if (batchList != null) {
              pendingBatchIndex++
              executeBatchWrite(promise)
            } else {
              promise.resolve(success)
              clearPending()
            }
          } catch (e: Exception) {
            promise.reject("ERR_WRITE_FAILED_AFTER_PERM", "Failed to write tags after getting permission: ${e.message}", e)
            clearPending()
          }
        } else {
          promise.reject("ERR_PERMISSION_DENIED", "Write permission was denied by user", null)
          clearPending()
        }
      }
    }

    AsyncFunction("acquireCastWakeLock") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      try {
        if (castWakeLock == null) {
          val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
          castWakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MMPlayer:LocalCastWakeLock").apply {
            setReferenceCounted(false)
          }
        }
        if (castWakeLock?.isHeld != true) {
          castWakeLock?.acquire(24 * 60 * 60 * 1000L) // Safe max 24 hours
        }

        if (castWifiLock == null) {
          val wifiManager = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
          castWifiLock = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            wifiManager.createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "MMPlayer:LocalCastWifiLock")
          } else {
            @Suppress("DEPRECATION")
            wifiManager.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "MMPlayer:LocalCastWifiLock")
          }.apply {
            setReferenceCounted(false)
          }
        }
        if (castWifiLock?.isHeld != true) {
          castWifiLock?.acquire()
        }
        Log.d("NativeAudioScanner", "LocalCast WakeLock & WifiLock acquired successfully")
        true
      } catch (e: Exception) {
        Log.e("NativeAudioScanner", "Error acquiring Cast locks: ${e.message}", e)
        false
      }
    }

    AsyncFunction("releaseCastWakeLock") {
      try {
        if (castWakeLock?.isHeld == true) {
          castWakeLock?.release()
        }
        if (castWifiLock?.isHeld == true) {
          castWifiLock?.release()
        }
        Log.d("NativeAudioScanner", "LocalCast WakeLock & WifiLock released successfully")
        true
      } catch (e: Exception) {
        Log.e("NativeAudioScanner", "Error releasing Cast locks: ${e.message}", e)
        false
      }
    }

    AsyncFunction("isBatteryOptimizationIgnored") {
      val context = appContext.reactContext ?: return@AsyncFunction true
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
          powerManager.isIgnoringBatteryOptimizations(context.packageName)
        } else {
          true
        }
      } catch (e: Exception) {
        Log.e("NativeAudioScanner", "Error checking battery optimization: ${e.message}", e)
        true
      }
    }

    AsyncFunction("requestIgnoreBatteryOptimizations") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      val activity = appContext.currentActivity ?: return@AsyncFunction false
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
          if (!powerManager.isIgnoringBatteryOptimizations(context.packageName)) {
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
              data = Uri.parse("package:${context.packageName}")
            }
            activity.startActivity(intent)
            true
          } else {
            true
          }
        } else {
          true
        }
      } catch (e: Exception) {
        Log.w("NativeAudioScanner", "Direct request battery optimization failed, opening general battery settings: ${e.message}")
        try {
          val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
          activity.startActivity(intent)
          true
        } catch (err: Exception) {
          try {
            val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
              data = Uri.parse("package:${context.packageName}")
            }
            activity.startActivity(intent)
            true
          } catch (fallbackErr: Exception) {
            Log.e("NativeAudioScanner", "All battery optimization intent fallbacks failed", fallbackErr)
            false
          }
        }
      }
    }

    AsyncFunction("generateVideoThumbnail") { videoUri: String, destPath: String ->
      val retriever = MediaMetadataRetriever()
      try {
        if (videoUri.startsWith("content://")) {
          val context = appContext.reactContext
          if (context != null) {
            retriever.setDataSource(context, Uri.parse(videoUri))
          } else {
            retriever.setDataSource(videoUri)
          }
        } else {
          val cleanPath = if (videoUri.startsWith("file://")) videoUri.substring(7) else videoUri
          retriever.setDataSource(cleanPath)
        }

        val bitmap: Bitmap? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
          retriever.getScaledFrameAtTime(500000, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 360, 640)
            ?: retriever.getScaledFrameAtTime(-1, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 360, 640)
            ?: retriever.getFrameAtTime(500000, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
            ?: retriever.frameAtTime
        } else {
          retriever.getFrameAtTime(500000, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
            ?: retriever.frameAtTime
        }

        if (bitmap != null) {
          val cleanDest = if (destPath.startsWith("file://")) destPath.substring(7) else destPath
          val file = File(cleanDest)
          file.parentFile?.mkdirs()
          FileOutputStream(file).use { out ->
            bitmap.compress(Bitmap.CompressFormat.JPEG, 80, out)
          }
          bitmap.recycle()
          destPath
        } else {
          null
        }
      } catch (e: Exception) {
        Log.e("NativeAudioScanner", "Error generating video thumbnail: ${e.message}")
        null
      } finally {
        try {
          retriever.release()
        } catch (_: Exception) {}
      }
    }
  }
}
