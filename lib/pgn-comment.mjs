export function encodePgnComment(text) {
  if (!/[{}]/.test(text)) return text;
  const bytes = new TextEncoder().encode(text);
  const encoded = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
  return text.replaceAll('{', '(').replaceAll('}', ')') + ' [%cbtext ' + encoded + ']';
}
