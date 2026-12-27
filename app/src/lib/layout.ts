// Constantes de layout compartidas.

import { Platform, type ViewStyle } from 'react-native';

// Ancho máximo del contenido en WEB: la app es mobile-first, así que en el
// navegador la centramos en una columna de este ancho en vez de estirarla de
// borde a borde de la ventana. En nativo no aplica (la pantalla es más estrecha
// que esto). Lo consumen App.tsx (la "carcasa" centrada) y useCardGrid (para
// medir las cartas contra la columna, no contra la ventana).
export const MAX_CONTENT_WIDTH = 480;

// Un <Modal> se pinta fuera de la "carcasa" de App.tsx y en web ocupa toda la
// ventana. Añadir esto al estilo de su panel (hoja inferior o pantalla
// completa) lo deja en la misma columna que la app; los márgenes `auto` centran
// también los paneles en `position: 'absolute'`. En nativo no añade nada.
export const webColumn: ViewStyle =
  Platform.OS === 'web' ? { width: '100%', maxWidth: MAX_CONTENT_WIDTH, marginHorizontal: 'auto' } : {};
