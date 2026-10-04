// Aviso en Home para descargar el pack de imágenes offline. Aparece mientras
// el pack no esté completo (settings.imagesDownloaded=false) y no se haya
// descartado en esta sesión. Tap = Ajustes (donde vive la descarga).
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { getSettings, subscribe as subSettings } from '../lib/settings';
import { colors, fonts, radii, spacing, type, pressedSurface, pressedStyle, HIT_SLOP } from '../theme';
import { Icon } from './Icon';
import { useT } from '../lib/i18n';

export function ImagePackBanner() {
  const t = useT();
  const navigation = useNavigation<any>();
  const [settings, setSettings] = useState(getSettings());
  const [dismissed, setDismissed] = useState(false);
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(-8)).current;

  useEffect(() => subSettings(() => setSettings(getSettings())), []);

  // El pack offline es solo móvil (imageStore no existe en web).
  const visible = Platform.OS !== 'web' && !settings.imagesDownloaded && !dismissed;

  useEffect(() => {
    if (!visible) return;
    let duration = 280;
    AccessibilityInfo.isReduceMotionEnabled?.().then((reduced) => {
      if (reduced) duration = 0;
      Animated.parallel([
        Animated.timing(opacity, { toValue: 1, duration, useNativeDriver: true }),
        Animated.timing(translateY, { toValue: 0, duration, useNativeDriver: true }),
      ]).start();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  if (!visible) return null;

  return (
    <Animated.View style={[s.wrap, { opacity, transform: [{ translateY }] }]}>
      {/* Sin rol 'button' en el contenedor: hay un botón Dismiss anidado
          (ver mismo fix en SetUpdateBanner.tsx) — evita <button> dentro de
          <button> sin afectar el tap-to-navigate. */}
      <Pressable
        style={({ pressed }) => [s.card, pressed && pressedSurface]}
        onPress={() => navigation.navigate('Settings')}
        accessibilityLabel={t('offline.banner.title')}
      >
        <View style={s.iconWrap}>
          <Icon name="cloud" size={18} color={colors.ghost} stroke={1.8} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.title}>{t('offline.banner.title')}</Text>
          <Text style={s.body}>{t('offline.banner.body')}</Text>
        </View>
        <Text style={s.cta}>{t('offline.banner.cta')}</Text>
        <Pressable
          onPress={() => setDismissed(true)}
          hitSlop={HIT_SLOP}
          accessibilityRole="button"
          accessibilityLabel={t('setUpdate.dismiss')}
          style={({ pressed }) => [s.dismissBtn, pressed && pressedStyle]}
        >
          <Icon name="close" size={14} color={colors.textMut} stroke={2} />
        </Pressable>
      </Pressable>
    </Animated.View>
  );
}

// Estilos copiados del patrón de SetUpdateBanner.tsx, adaptados al banner con
// CTA de texto (`cta`) en vez de un solo mensaje (`msg`).
const s = StyleSheet.create({
  wrap: {},
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: colors.ghostDim,
    borderWidth: 1,
    borderColor: colors.ghostGlow,
  },
  iconWrap: { width: 28, height: 28, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface2 },
  title: { fontSize: type.label, fontFamily: fonts.uiSemi, color: colors.text },
  body: { fontSize: 12, fontFamily: fonts.ui, color: colors.textMut, marginTop: 2 },
  cta: { fontSize: type.label, fontFamily: fonts.uiSemi, color: colors.accent },
  dismissBtn: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
});
