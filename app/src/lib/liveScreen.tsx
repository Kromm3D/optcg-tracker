// Las pantallas leen CARDS/CARD_LIST al renderizar y memorizan lo derivado. Al
// cambiar el índice (ver data/loadIndex.ts) se vuelve a montar su contenido; el
// estado de navegación no se toca.

import React, { useSyncExternalStore, type ComponentType } from 'react';
import { getIndexVersion, subscribeIndex } from '../data/loadIndex';

const wrapped = new Map<ComponentType<any>, ComponentType<any>>();

/** Siempre devuelve el mismo envoltorio por componente: si no, React Navigation
 *  lo remontaría en cada render. */
export function liveScreen<P extends object>(Screen: ComponentType<P>): ComponentType<P> {
  let Live = wrapped.get(Screen) as ComponentType<P> | undefined;
  if (!Live) {
    Live = (props: P) => {
      const version = useSyncExternalStore(subscribeIndex, getIndexVersion);
      return <Screen key={version} {...props} />;
    };
    wrapped.set(Screen, Live);
  }
  return Live;
}
