# Compresor de video y GIF

App web instalable (PWA) que reduce el peso de videos y GIFs en el propio dispositivo, sin subirlos a ningún servidor, sin límite de tamaño y sin marca de agua. En español e inglés.

**Usarla:** https://pancracio38.github.io/compresor/

## Qué hace

- **Comprimir video**, con dos modos:
  - *Lo más liviano sin que se note* (predeterminado): calidad constante, como hacen los que publican anime. Antes de empezar estima cuánto pesará.
  - *Un peso máximo*: prueba unos tramos del video y elige la mejor calidad que entra en ese peso; si no alcanza, baja la resolución en vez de llenar la imagen de bloques.
  - Usa el códec más eficiente del navegador: HEVC por la tarjeta gráfica (Chrome), AV1 (Edge) o H.264 (“Compatible con todo”). Si un códec falla en el dispositivo, pasa solo al siguiente.
  - Opciones: resolución, fluidez (cuadros por segundo), girar y quitar el audio. El audio AAC se copia sin recomprimir cuando se puede.
- **Recortar** el inicio y el fin, con vista de los cuadros.
- **Convertir un video en GIF** (hasta 30 s) y **comprimir GIFs** a pesos muy bajos (256 KB, 512 KB…).
- **Sacar solo el audio** en M4A.
- **Varios archivos a la vez**: en Chrome y Edge se guardan directo en una carpeta.
- **Ver el resultado**: reproductor y comparación cuadro a cuadro con el original.
- Compartir el resultado desde el celular, pegar archivos con Ctrl+V y funcionar sin internet.

No conserva los subtítulos internos (ASS de los MKV).

## Publicación

Se publica con GitHub Pages desde la rama `main`: cada cambio que se sube aparece solo en la app instalada.

## Créditos

[Mediabunny](https://github.com/Vanilagy/mediabunny) 1.66.7 (MPL-2.0), [gifenc](https://github.com/mattdesl/gifenc) 1.0.3 (MIT), letras Inter y Space Grotesk (SIL OFL).
