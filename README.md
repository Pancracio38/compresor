# Compresor de video y GIF

App web instalable (PWA) que reduce el peso de videos y GIFs en el propio dispositivo, sin subirlos a ningún servidor.

- **Video:** recomprime a MP4 (H.264 + AAC) con WebCodecs, con el peso final que elijas (de 10 MB a lo que quieras). Baja la resolución sola si hace falta.
- **GIF:** busca la mejor combinación de tamaño, colores y cuadros para no pasarse del peso elegido (por ejemplo 256 KB, 512 KB o el 10 % del original).

Funciona en Chrome y Edge actualizados. Se publica con GitHub Pages: cada cambio que se sube a la rama `main` aparece solo en la app.

Librerías incluidas: [Mediabunny](https://github.com/Vanilagy/mediabunny) 1.66.7 (MPL-2.0) y [gifenc](https://github.com/mattdesl/gifenc) 1.0.3 (MIT).
