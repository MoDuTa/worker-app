import { Platform, StyleSheet, type TextStyle } from 'react-native';

export const font = {
  regular: 'PretendardRegular',
  semibold: 'PretendardSemiBold',
  bold: 'PretendardBold',
};

export const type = StyleSheet.create({
  title: { fontFamily: font.bold, fontSize: 30, lineHeight: 39, letterSpacing: -0.65 },
  heading: { fontFamily: font.bold, fontSize: 20, lineHeight: 28, letterSpacing: -0.3 },
  body: { fontFamily: font.regular, fontSize: 16, lineHeight: 25, letterSpacing: -0.18 },
  label: { fontFamily: font.semibold, fontSize: 14, lineHeight: 21, letterSpacing: -0.15 },
  caption: { fontFamily: font.regular, fontSize: 13, lineHeight: 20, letterSpacing: -0.1 },
  action: { fontFamily: font.bold, fontSize: 16, lineHeight: 23, letterSpacing: -0.2 },
  amount: { fontFamily: font.bold, fontSize: 36, lineHeight: 46, letterSpacing: -0.8, fontVariant: ['tabular-nums'] },
});

// Prefer whole Korean words. A long identifier can still wrap inside its container.
export const wrap: TextStyle | undefined = Platform.OS === 'web'
  ? ({ wordBreak: 'keep-all', overflowWrap: 'anywhere' } as TextStyle)
  : undefined;
