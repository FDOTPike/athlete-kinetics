/**
 * Disclosure — §1b inline disclosure.
 *
 * 56pt trigger row. Chevron rotates on open (Animated.timing, 160 ms).
 * Context is never presented in a modal — always inline.
 * Controlled and uncontrolled modes.
 *
 * Law: zero hex literals. No chalk.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useStore } from '../../state/useStore';
import { theme } from '../../theme/theme';
import { motionDuration } from './motionDuration';

export interface DisclosureProps {
  label: string;
  hint?: string;
  hintTestID?: string;
  compact?: boolean;
  heading?: React.ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  accessibilityLabel?: string;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function Disclosure({
  label,
  hint,
  hintTestID,
  compact = false,
  heading,
  defaultOpen = false,
  open,
  onOpenChange,
  accessibilityLabel,
  children,
  style,
  testID,
}: DisclosureProps): React.JSX.Element {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const expanded = open ?? uncontrolledOpen;

  const rotation = useRef(new Animated.Value(expanded ? 1 : 0)).current;
  const didMount = useRef(false);
  useEffect(() => {
    if (!didMount.current) {
      didMount.current = true;
      return;
    }
    Animated.timing(rotation, {
      toValue: expanded ? 1 : 0,
      duration: motionDuration(theme.motion.state.duration),
      useNativeDriver: false,
    }).start();
  }, [expanded, rotation]);

  const toggle = (): void => {
    const next = !expanded;
    if (open === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  const chevronRotation = rotation.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '180deg'],
  });

  const chevron = (
    <Animated.Text
      style={[styles.chevron, { transform: [{ rotate: chevronRotation }] }]}
    >
      ⌄
    </Animated.Text>
  );

  if (compact) {
    return (
      <View style={style} testID={testID}>
        <View style={styles.compactRow}>
          <View style={styles.compactHeading}>
            {heading ?? <Text style={styles.triggerLabel}>{label}</Text>}
          </View>
          <Pressable
            onPress={toggle}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel ?? `${expanded ? 'Hide' : 'Show'} details for ${label}`}
            accessibilityState={{ expanded }}
            style={styles.compactTrigger}
          >
            {chevron}
          </Pressable>
        </View>
        {expanded && children}
      </View>
    );
  }

  return (
    <View style={[styles.container, style]} testID={testID}>
      <Pressable
        onPress={toggle}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ expanded }}
        style={({ pressed }) => [
          styles.trigger,
          pressed && styles.triggerPressed,
        ]}
      >
        <View style={styles.triggerCopy}>
          <Text style={styles.triggerLabel}>{label}</Text>
          {hint !== undefined && !expanded && (
            <Text style={styles.triggerHint} testID={hintTestID}>{hint}</Text>
          )}
        </View>
        {chevron}
      </Pressable>
      {expanded && (
        <View style={styles.body}>
          {children}
        </View>
      )}
    </View>
  );
}

type CompactDescriptionProps = Pick<DisclosureProps, 'label' | 'heading' | 'children' | 'style' | 'testID'>;

export function CompactDescription(props: CompactDescriptionProps): React.JSX.Element {
  const expanded = useStore((state) => state.uiPreferences?.descriptionMode === 'expanded');
  return <Disclosure key={String(expanded)} {...props} compact defaultOpen={expanded} />;
}

const styles = StyleSheet.create({
  compactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space[2],
  },
  compactHeading: { flex: 1, minWidth: 0 },
  compactTrigger: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: theme.touch.min,
    minHeight: theme.touch.min,
  },
  container: {
    borderWidth: 1,
    borderColor: theme.color.line,
    borderRadius: theme.radius.control,
    backgroundColor: theme.color.ink1,
    overflow: 'hidden',
  },
  trigger: {
    minWidth: theme.touch.min,
    minHeight: theme.touch.min,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.space[4], // 16
    paddingVertical: theme.space[3],   // 12
    gap: theme.space[3],               // 12
  },
  triggerPressed: {
    backgroundColor: theme.color.ink0,
  },
  triggerCopy: {
    flex: 1,
    gap: theme.space[1], // 4
  },
  triggerLabel: {
    ...theme.font.body,
    fontFamily: theme.font.family,
    color: theme.color.textHi,
    fontWeight: '700',
  },
  triggerHint: {
    ...theme.font.label,
    fontFamily: theme.font.family,
    color: theme.color.textMid,
  },
  chevron: {
    ...theme.font.body,
    fontFamily: theme.font.family,
    color: theme.color.textMid,
    fontSize: 20,
  },
  body: {
    borderTopWidth: 1,
    borderTopColor: theme.color.line,
    padding: theme.space[4], // 16
    gap: theme.space[3],     // 12
  },
});
