import { useState } from "react";

// 펼쳐 둔 블록. 블록을 펼쳐도 이미 펼친 블록은 그대로 둔다
export function useOpenStops() {
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(new Set());

  return {
    isOpen: (key: string) => openKeys.has(key),
    toggle(key: string) {
      setOpenKeys((current) => {
        const next = new Set(current);
        if (!next.delete(key)) {
          next.add(key);
        }
        return next;
      });
    }
  };
}

export type OpenStops = ReturnType<typeof useOpenStops>;
