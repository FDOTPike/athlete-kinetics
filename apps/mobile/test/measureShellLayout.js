import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { StyleSheet } from 'react-native';

export function measureShellLayout(root, { width, height }, textSizes = {}) {
  function layoutNodes(instance) {
    if (typeof instance === 'string') return [];
    if (typeof instance.type !== 'string') return instance.children.flatMap(layoutNodes);
    const { testID, style, accessibilityLabel } = instance.props;
    const text = instance.type === 'Text' ? instance.children[0] : undefined;
    const textSize = typeof text === 'string' ? textSizes[text] : undefined;
    // The body is the shell's flex slot. Its scroll contents and native text
    // measurement are outside this shell layout fixture.
    const children = testID === 'shell-body' || instance.type === 'Text'
      ? []
      : instance.children.flatMap(layoutNodes);
    const key = testID ?? (textSize ? text : accessibilityLabel && `control:${accessibilityLabel}`);
    return [{ testID: key, style: StyleSheet.flatten(style), textSize, children }];
  }

  // Jest's React Native renderer stops at host props. Run the Yoga layout
  // pass in Node so the ESM/WASM bindings stay outside Jest's Babel runtime.
  const output = execFileSync(process.execPath, [join(__dirname, 'measureShellLayout.mjs')], {
    input: JSON.stringify({ width, height, root: layoutNodes(root)[0] }),
    encoding: 'utf8',
  });
  return JSON.parse(output);
}
