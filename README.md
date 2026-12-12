# Compresor de video y GIF

App web instalable (PWA) que reduce el peso de videos y GIFs en el propio dispositivo, sin subirlos a ningún servidor.

- **Video:** dos modos.
  - *Lo más liviano sin que se note* (predeterminado): calidad constante, como hacen los que publican anime. El video usa solo los datos que cada escena necesita. Antes de empezar estima cuánto pesará.
  - *Un peso máximo*: prueba unos tramos del video y elige la mejor calidad que entra en ese peso; si no alcanza, baja la resolución en vez de llenar la imagen de bloques.
  - Usa el códec más eficiente del navegador: HEVC por la tarjeta gráfica (Chrome), AV1 (Edge) o H.264 (opción “Compatible con todo”). Sale en MP4. El audio AAC se copia sin recomprimir cuando se puede. Sirve para archivos de cualquier tamaño: en Chrome y Edge se va escribiendo directo al disco.
  - No conserva los subtítulos internos (ASS de los MKV).
- **GIF:** busca la mejor combinación de tamaño, colores y cuadros para no pasarse del peso elegido (por ejemplo 256 KB, 512 KB o el 10 % del original).

Funciona en Chrome y Edge actualizados. Se publica con GitHub Pages: cada cambio que se sube a la rama `main` aparece solo en la app.

Librerías incluidas: [Mediabunny](https://github.com/Vanilagy/mediabunny) 1.66.7 (MPL-2.0) y [gifenc](https://github.com/mattdesl/gifenc) 1.0.3 (MIT).
