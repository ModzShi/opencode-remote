import React, { useState } from 'react';
import { TextInput, View, Text, StyleSheet, StyleProp, ViewStyle } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { fonts, radius } from '@/theme';

interface InputProps extends React.ComponentPropsWithoutRef<typeof TextInput> {
  label?: string;
  error?: string;
  helperText?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
}

export const Input = React.forwardRef<React.ComponentRef<typeof TextInput>, InputProps>(
  (
    { label, error, helperText, leftIcon, rightIcon, style, containerStyle, onFocus, onBlur, ...props },
    ref
  ) => {
    const { colors } = useTheme();
    const [focused, setFocused] = useState(false);

    return (
      <View style={[styles.container, containerStyle]}>
        {label ? (
          <Text style={[styles.label, { color: colors.mutedForeground }]}>{label}</Text>
        ) : null}
        <View
          style={[
            styles.inputWrapper,
            {
              borderColor: error ? colors.destructive : focused ? colors.ring : colors.inputBorder,
              backgroundColor: colors.input,
              shadowColor: focused ? colors.ring : colors.shadow,
              shadowOpacity: focused ? 0.18 : 0,
            },
          ]}
        >
          {leftIcon ? <View style={styles.iconWrapper}>{leftIcon}</View> : null}
          <TextInput
            ref={ref}
            placeholderTextColor={colors.mutedForeground}
            selectionColor={colors.primary}
            onFocus={(event) => {
              setFocused(true);
              onFocus?.(event);
            }}
            onBlur={(event) => {
              setFocused(false);
              onBlur?.(event);
            }}
            style={[styles.input, { color: colors.foreground }, style]}
            {...props}
          />
          {rightIcon ? <View style={styles.iconWrapper}>{rightIcon}</View> : null}
        </View>
        {error ? (
          <Text style={[styles.errorText, { color: colors.destructive }]}>{error}</Text>
        ) : helperText ? (
          <Text style={[styles.helperText, { color: colors.mutedForeground }]}>{helperText}</Text>
        ) : null}
      </View>
    );
  }
);

Input.displayName = 'Input';

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  label: {
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    marginBottom: 7,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    minHeight: 48,
    shadowOffset: { width: 0, height: 0 },
    shadowRadius: 10,
  },
  iconWrapper: {
    paddingHorizontal: 4,
  },
  input: {
    flex: 1,
    fontSize: 15.5,
    fontFamily: fonts.ui,
    paddingVertical: 12,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 5,
  },
  helperText: {
    fontSize: 12,
    marginTop: 5,
  },
});
