# Servidor de biblioteca MMPlayer

Sirve MP3, FLAC y M4A en modo lectura desde una carpeta local o una carpeta pública de Google Drive. Necesita Node.js 24 y las dependencias del workspace instaladas desde la raíz del repositorio. Para conectar Drive directamente, abre **Tu biblioteca → Nube → Google Drive** en MMPlayer y pega el enlace público de la carpeta junto con una clave de Google Cloud con Drive API habilitada. Ese flujo funciona sin instalar este servidor. [Listado público y claves de API](https://developers.google.com/workspace/drive/api/guides/search-files?hl=en)

| Variable de entorno | Valor |
| --- | --- |
| `MMPLAYER_SERVER_ROOT` | Ruta a la carpeta de música. |
| `MMPLAYER_SERVER_DRIVE_URL` | Enlace de la carpeta pública de Google Drive. Se usa en lugar de `MMPLAYER_SERVER_ROOT`. |
| `MMPLAYER_SERVER_DRIVE_API_KEY` | Clave del proyecto de Google Cloud con Drive API habilitada. Solo la usa el servidor. |
| `MMPLAYER_SERVER_TOKEN` | Token privado de 32 caracteres como mínimo. Genera uno aleatorio para cada instalación. |
| `MMPLAYER_SERVER_NAME` | Nombre opcional que verá la app. |
| `MMPLAYER_SERVER_HOST` | Dirección de escucha. Por defecto `127.0.0.1`. |
| `MMPLAYER_SERVER_PORT` | Puerto. Por defecto `4788`. |
| `MMPLAYER_SERVER_TLS_CERT` | Ruta al certificado TLS con su cadena en PEM. |
| `MMPLAYER_SERVER_TLS_KEY` | Ruta a la clave TLS en PEM. Configurar junto al certificado. |
| `MMPLAYER_SERVER_STATE_DIRECTORY` | Directorio donde conservar el ID de la biblioteca y el índice de metadatos de Drive. Por defecto `.mmplayer-server` en el directorio personal de la cuenta que ejecuta el servicio. |

Para generar un token, ejecuta `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"` y guarda el resultado como variable de entorno en la configuración privada del servicio.

Ejecuta `npm run server` desde la raíz. Para conectar un teléfono u otro equipo, publica un endpoint HTTPS con un certificado de confianza. Puedes configurar las opciones TLS del servidor y escuchar en la interfaz adecuada, o mantener la escucha en loopback y añadir un proxy HTTPS que reenvíe al puerto 4788. Un ejemplo de configuración con Caddy y un dominio preparado es el siguiente.

```caddyfile
musica.example.com {
    reverse_proxy 127.0.0.1:4788
}
```

En **Tu biblioteca → Nube**, añade el servidor con la URL HTTPS y el token. El catálogo se actualiza cuando se solicita la primera página y reutiliza los metadatos previamente leídos mientras el proceso sigue activo. Mover una pista conserva su ID si el sistema de archivos mantiene su identidad. Si una actualización cambia el catálogo durante la paginación, vuelve a cargar desde la primera página.

## Carpeta pública de Google Drive

En Drive, comparte la carpeta con **Cualquier persona con el enlace** y habilita la descarga. Conserva el enlace completo si contiene `resourcekey`. En Google Cloud, habilita **Google Drive API** y crea una clave restringida a esa API. La clave se queda en el servidor. En la app se sigue usando la dirección del servidor MMPlayer y su token. [Compartir en Drive](https://support.google.com/drive/answer/7166529) · [Listado público y claves de API](https://developers.google.com/workspace/drive/api/guides/search-files#search-for-files-in-a-publicly-shared-folder) · [Claves de recurso](https://developers.google.com/workspace/drive/api/guides/resource-keys)

Ejemplo desde PowerShell para ejecutarlo junto a una instancia local en el puerto 4788.

```powershell
Remove-Item Env:MMPLAYER_SERVER_ROOT -ErrorAction SilentlyContinue
$env:MMPLAYER_SERVER_DRIVE_URL = Read-Host 'Enlace público de la carpeta'
$env:MMPLAYER_SERVER_DRIVE_API_KEY = Read-Host 'Clave de Google Drive API'
$env:MMPLAYER_SERVER_TOKEN = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))"
$env:MMPLAYER_SERVER_PORT = '4789'
npm run server
```

Guarda el token de MMPlayer en la configuración privada del servicio para conservarlo tras reiniciar. El servidor recorre subcarpetas, omite los accesos directos y transmite el audio original mediante peticiones de rango. Al indexar, lee la etiqueta ID3 y un fragmento de audio en MP3, o los bloques pertinentes en FLAC. Si los metadatos no se pueden interpretar dentro de esos límites, usa el nombre del archivo. Las carátulas embebidas siguen el límite de 2 MiB de MMPlayer. Una transferencia de metadatos fallida conserva el último catálogo completo. [Descargas parciales de Drive](https://developers.google.com/workspace/drive/api/guides/manage-downloads#partial_download)

Para el Xiaomi conectado por USB, se puede reenviar el puerto con `adb reverse tcp:4789 tcp:4789` y añadir `http://127.0.0.1:4789` en **Tu biblioteca → Nube**. Mantén el mismo montaje HTTPS de la sección anterior para usarlo desde fuera del PC o sin USB.

Las pruebas arrancan un servidor temporal en `127.0.0.1`. Ejecuta `npm run server:test:coverage` para verificarlas y escribir `coverage/server-lcov.info`. [Proxy inverso de Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)
