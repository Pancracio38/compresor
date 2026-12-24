<img src="marca/oso.webp" alt="" width="150">

# Kuma

Comprime, convierte, recorta y mejora videos, fotos, GIFs y audio en tu propio dispositivo: nada se sube a internet, no hay límite de tamaño y no pone marca de agua. Es una página que también se instala como app (PWA), en español e inglés.

**Usarla:** https://pancracio38.github.io/compresor/

## Qué hace

| Modo | Para qué sirve |
| --- | --- |
| **Comprimir** | Videos, fotos, GIFs y audio más livianos. *Automático* baja todo lo que se puede sin que se note; *Elegir el peso* busca la mejor calidad que entra en ese máximo. |
| **Convertir** | HEIC, AVIF, TIFF, SVG, ICO, BMP, WebP, PNG y JPG a JPG, PNG, WebP, AVIF, GIF, BMP, ICO o PDF (varias en uno solo). MP4, MOV, MKV y WebM entre sí, o a GIF, WebP animado, AVIF animado y audio. MP3, WAV, M4A, OGG y FLAC entre sí. GIF, WebP y AVIF animados entre sí, o a MP4 y WebM. |
| **Recortar y editar** | Cortar un trozo de un video o un GIF viéndolo en marcha (línea de tiempo con sus cuadros, cuadro a cuadro y vista de cerca), recortar una zona guiándose por el cuadro que uno elija (con detección de bordes negros), girar viéndolo al momento, cambiar la velocidad sin cambiar el tono, emparejar el volumen y quitar ruido. Sale en el mismo formato que entró. |
| **Quitar fondo** | De fotos, dibujos y GIFs, solo o a mano: se marca lo que se queda y lo que se quita por piezas, por color o con pincel. En un GIF, o en un video al hacer un sticker, se marca un cuadro y los demás lo siguen. |
| **Mejorar calidad** | Agranda ×2 o ×4 fotos, GIFs y videos cortos. |
| **Stickers de WhatsApp** | Paquetes de 3 a 30 stickers, fijos o animados (512×512, 100 KB o 500 KB). Se descargan como `.wastickers` o se pasan con la app de Android **Añadir stickers** (`descargas/anadir-stickers.apk`, código aparte). |
| **Hacer un GIF**, **Unir videos**, **Sacar el audio**, **Sacar fotos** | Desde uno o varios videos. |

Cada modo tiene su enlace: `#comprimir`, `#convertir`, `#recortar`, `#quitar-fondo`, `#mejorar`, `#stickers`, `#hacer-gif`, `#unir-videos`, `#sacar-audio` y `#sacar-fotos`.

Con **Seguir editando**, el resultado se vuelve a abrir en cualquier modo.

Además: varios archivos a la vez, comparación del antes y el después, ajustes guardados, historial en el dispositivo, aviso al terminar, Compartir → Kuma desde la galería de Android, pegar con Ctrl+V y uso sin internet.

Los subtítulos de adentro de un MKV todavía no se conservan.

## Cómo está hecho

HTML, CSS y JavaScript sin compilar. Se publica con GitHub Pages desde la rama `main`: lo que se sube aparece solo en la página y en la app instalada.

- `index.html` (página), `estilo.css` (diseño), `i18n.js` (todos los textos), `app.js` (todo lo demás), `ai.js` (inteligencia artificial), `seleccion.js` (quitar el fondo a mano), `avif.js` (crear AVIF), `sw.js` (uso sin internet).
- `marca/` (logo), `fuentes/`, `lib/`, `ort/` y `modelos/` (se cargan solo cuando hacen falta).
- **Al publicar una versión** se cambia el número en `sw.js` y en `index.html` (los `?v=` y el del pie).

El video usa el códec más eficiente del navegador (HEVC, AV1 o H.264) y pasa solo al siguiente si uno falla. La inteligencia artificial corre con WebGPU, o con WebAssembly si no hay; en celulares se elige según el equipo para no trabarlo.

## Créditos

[Mediabunny](https://github.com/Vanilagy/mediabunny) 1.66.7 (MPL-2.0), [gifenc](https://github.com/mattdesl/gifenc) 1.0.3 (MIT), [ONNX Runtime Web](https://onnxruntime.ai) 1.31.1 (MIT), letras [Fredoka](https://github.com/hafontia/Fredoka-One) y [Nunito](https://github.com/googlefonts/nunito) (SIL OFL).

En `lib/`:
- `heic-to.js`: [heic-to](https://github.com/hoppergee/heic-to) con [libheif](https://github.com/strukturag/libheif) (LGPL-3.0, sin modificar).
- `UTIF.js`: [UTIF.js](https://github.com/photopea/UTIF.js) (MIT).
- `mp3-encoder.js`: [@mediabunny/mp3-encoder](https://github.com/Vanilagy/mediabunny) (MPL-2.0) con LAME (LGPL).

En `modelos/`:
- `isnet-general.onnx`: [IS-Net / DIS](https://github.com/xuebinqin/DIS) (Apache-2.0), exportado por [IMG.LY](https://huggingface.co/imgly/isnet-general-onnx).
- `isnet-anime.onnx`: [anime-segmentation](https://github.com/SkyTNT/anime-segmentation) de SkyTNT (Apache-2.0), versión ONNX de [BritishWerewolf/IS-Net-Anime](https://huggingface.co/BritishWerewolf/IS-Net-Anime) pasada a fp16.
- `realesr-general-x4v3.onnx`: [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (BSD-3-Clause).
- `mobilesam-encoder.onnx` y `sam-decoder2.onnx`: [MobileSAM](https://github.com/ChaoningZhang/MobileSAM) y [Segment Anything](https://github.com/facebookresearch/segment-anything) (Apache-2.0), versión ONNX de [Heliosoph/sam-onnx](https://huggingface.co/Heliosoph/sam-onnx). El segundo está simplificado para esta página, con los pesos en media precisión. Ver `LICENSE-mobilesam.md`.
