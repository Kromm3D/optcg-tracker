// Estado "esto ya no existe" de las pantallas de detalle: el mazo o la wishlist
// de la ruta se borró (aquí o por la sync) o la URL apunta a uno desconocido.

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, fonts, spacing, type } from '../theme';
import { useT } from '../lib/i18n';
import type { TKey } from '../i18n/en';
import { Button } from './Button';

export function MissingItem({ messageKey, onBack }: { messageKey: TKey; onBack: () => void }) {
  const t = useT();
  return (
    <View style={s.root}>
      <Text style={s.message}>{t(messageKey)}</Text>
      <Button title={t('common.goBack')} onPress={onBack} />
    </View>
  );
}

const s = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.lg,
    padding: spacing.xl,
  },
  message: { fontSize: type.h2, fontFamily: fonts.display, color: colors.text, textAlign: 'center' },
});
