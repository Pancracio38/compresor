# Compresor de video, GIF e imágenes

App web instalable (PWA) que reduce el peso de videos, GIFs e imágenes en el propio dispositivo, sin subirlos a ningún servidor, sin límite de tamaño y sin marca de agua. En español e inglés.

**Usarla:** https://pancracio38.github.io/compresor/

## Qué hace

- **Primero se elige qué hacer** (comprimir, convertir, recortar y editar, mejorar calidad, quitar fondo, hacer un GIF, unir videos, sacar el audio o sacar fotos) y después se eligen los archivos; solo aparecen las opciones de ese objetivo.
- **Convertir formato**: fotos HEIC/HEIF (iPhone, Pinterest), AVIF, TIFF, SVG, ICO, BMP, WebP, PNG y JPG a JPG, PNG, WebP, GIF, BMP, ICO o PDF (varias imágenes en un solo PDF); videos MP4, MOV, MKV y WebM entre sí (si el códec cabe, se copia sin volver a comprimir) o a GIF, MP3, M4A, WAV u OGG; audio MP3, WAV, M4A, OGG y FLAC entre sí; GIF a MP4 o WebM.
- **Comprimir video**, con dos modos:
  - *Lo más liviano sin que se note* (predeterminado): calidad constante, como hacen los que publican anime. Antes de empezar estima cuánto pesará.
  - *Un peso máximo*: prueba unos tramos del video y elige la mejor calidad que entra en ese peso; si no alcanza, baja la resolución en vez de llenar la imagen de bloques.
  - Usa el códec más eficiente del navegador: HEVC por la tarjeta gráfica (Chrome), AV1 (Edge) o H.264 (“Compatible con todo”). Si un códec falla en el dispositivo, pasa solo al siguiente.
  - Opciones: resolución, fluidez (cuadros por segundo), girar y quitar el audio. El audio AAC se copia sin recomprimir cuando se puede.
- **Recortar** el inicio y el fin, con vista de los cuadros, y **recortar una zona** de la imagen (libre o 16:9, 9:16, 1:1…), con detección automática de bordes negros.
- **Velocidad**: de 0.5× (cámara lenta) a 2×; el audio cambia de ritmo sin cambiar el tono (WSOLA).
- **Mejorar el audio**: volumen parejo (medido y ajustado, con compresor y limitador) y menos ruido (filtro de graves y compuerta).
- **Unir varios videos** en uno solo.
- **Sacar fotos** de un video: un cuadro, una hoja con 16 miniaturas o un cuadro cada N segundos (en ZIP o en una carpeta).
- **Convertir un video en GIF** (hasta 30 s) y **comprimir GIFs** a pesos muy bajos (256 KB, 512 KB…).
- **Sacar solo el audio** en M4A.
- **Imágenes**: quitar el fondo (modelo para fotos o para dibujos/anime, también en GIFs cuadro por cuadro), mejorar la calidad agrandando ×2 o ×4 con IA (también GIFs y videos, cuadro por cuadro), y comprimir a WebP, JPG o PNG al peso elegido. La IA corre en el dispositivo con ONNX Runtime (WebGPU, o WebAssembly si no hay); los modelos se descargan la primera vez y quedan guardados. También se puede elegir a mano qué se queda: tocas o pintas sobre la pieza y la app la encuentra entera (en GIFs y videos la sigue cuadro a cuadro). La velocidad de la IA se ajusta sola al equipo (en celulares potentes usa la tarjeta gráfica) y se puede cambiar a mano.
- **Stickers de WhatsApp**: de fotos, GIFs o videos (hasta 10 s), con fondo quitado opcional, borde blanco, WebP de 512×512 ajustado al peso que pide WhatsApp (100 KB fijos, 500 KB animados; el WebP animado se arma en el navegador). Se exporta el paquete (.wastickers, con ícono de 96×96) o se comparte a la app Android **Añadir stickers** (`descargas/anadir-stickers.apk`, código en un proyecto aparte), que lo añade a WhatsApp con su aviso oficial.
- **Mis ajustes** (favoritos), **historial** local y **aviso** al terminar.
- **Compartir → Compresor** desde la galería de Android (share target).
- **Varios archivos a la vez**: en Chrome y Edge se guardan directo en una carpeta.
- **Ver el resultado**: reproductor y comparación cuadro a cuadro con el original.
- Compartir el resultado desde el celular, pegar archivos con Ctrl+V y funcionar sin internet.

No conserva los subtítulos internos (ASS de los MKV).

## Publicación

Se publica con GitHub Pages desde la rama `main`: cada cambio que se sube aparece solo en la app instalada.

## Créditos

[Mediabunny](https://github.com/Vanilagy/mediabunny) 1.66.7 (MPL-2.0), [gifenc](https://github.com/mattdesl/gifenc) 1.0.3 (MIT), [ONNX Runtime Web](https://onnxruntime.ai) 1.31.1 (MIT), letras Inter y Space Grotesk (SIL OFL).

Modelos en `modelos/`:
- `lib/heic-to.js`: [heic-to](https://github.com/hoppergee/heic-to) con [libheif](https://github.com/strukturag/libheif) (LGPL-3.0, sin modificar). `lib/UTIF.js`: [UTIF.js](https://github.com/photopea/UTIF.js) (MIT). `lib/mp3-encoder.js`: [@mediabunny/mp3-encoder](https://github.com/Vanilagy/mediabunny) (MPL-2.0) con LAME (LGPL). Se cargan solo cuando hacen falta.
- `isnet-general.onnx`: [IS-Net / DIS](https://github.com/xuebinqin/DIS) (Apache-2.0), exportado por [IMG.LY](https://huggingface.co/imgly/isnet-general-onnx).
- `isnet-anime.onnx`: [anime-segmentation](https://github.com/SkyTNT/anime-segmentation) de SkyTNT (Apache-2.0), versión ONNX de [BritishWerewolf/IS-Net-Anime](https://huggingface.co/BritishWerewolf/IS-Net-Anime) pasada a fp16.
- `realesr-general-x4v3.onnx`: [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (BSD-3-Clause).
- `mobilesam-encoder.onnx` y `sam-decoder.onnx`: [MobileSAM](https://github.com/ChaoningZhang/MobileSAM) y [Segment Anything](https://github.com/facebookresearch/segment-anything) (Apache-2.0), versión ONNX de [Heliosoph/sam-onnx](https://huggingface.co/Heliosoph/sam-onnx). Ver `LICENSE-mobilesam.md`.
