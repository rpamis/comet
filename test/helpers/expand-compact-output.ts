// 独立消费方按 RFC 6901 恢复，避免以投影实现本身充当测试预言机。
export function expandCompactOutput(view: Record<string, unknown>): Record<string, unknown> {
  const result = structuredClone(view);
  const metadata = result.outputView as { references: Record<string, string> };
  delete result.outputView;
  const tokens = (pointer: string) =>
    pointer
      .slice(1)
      .split('/')
      .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'));
  const restore = (pointer: string): unknown => {
    const target = metadata.references[pointer];
    if (target !== undefined) {
      const value = structuredClone(restore(target));
      const parts = tokens(pointer);
      const key = parts.pop()!;
      let parent: any = result;
      for (const part of parts) parent = parent[part];
      Object.defineProperty(parent, key, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
      delete metadata.references[pointer];
    }
    let value: any = result;
    for (const part of tokens(pointer)) value = value[part];
    // 目标子树本身也可能包含更早的引用。
    for (const child of Object.keys(metadata.references)) {
      if (child.startsWith(`${pointer}/`)) restore(child);
    }
    return value;
  };
  for (const pointer of Object.keys(metadata.references)) restore(pointer);
  return result;
}
