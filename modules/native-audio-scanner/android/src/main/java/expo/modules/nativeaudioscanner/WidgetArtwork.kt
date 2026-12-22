package expo.modules.nativeaudioscanner

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import java.net.URL

internal fun loadWidgetArtwork(context: Context, location: String): Bitmap? {
    val uri = Uri.parse(location)
    fun decode(options: BitmapFactory.Options): Bitmap? {
        val input = when (uri.scheme) {
            "http", "https" -> URL(location).openConnection().apply {
                connectTimeout = 1500
                readTimeout = 1500
            }.getInputStream()
            "content" -> context.contentResolver.openInputStream(uri)
            else -> return BitmapFactory.decodeFile(location.removePrefix("file://"), options)
        }
        return input?.use { BitmapFactory.decodeStream(it, null, options) }
    }
    return try {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        decode(bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        val longest = maxOf(bounds.outWidth, bounds.outHeight)
        val options = BitmapFactory.Options().apply {
            inSampleSize = Integer.highestOneBit((longest - 1) / 256) * 2
            inSampleSize = maxOf(1, inSampleSize)
        }
        decode(options)
    } catch (_: Exception) {
        null
    }
}
