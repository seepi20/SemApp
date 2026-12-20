import { StyleSheet, Text as RNText, type TextProps } from 'react-native';
import { font } from './theme';

/** Text de React Native con Overpass por defecto (un estilo con fontFamily propia la sustituye). */
export function Text({ style, ...rest }: TextProps) {
  const flat = StyleSheet.flatten(style);
  return <RNText {...rest} style={flat?.fontFamily ? style : [{ fontFamily: font.regular }, style]} />;
}
