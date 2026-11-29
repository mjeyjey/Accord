import { useEffect, useState } from "react";

// Keeps the skeleton visible briefly so cached pages still animate in.
export function useMinWait(ready, ms = 450) {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), ms);
    return () => clearTimeout(t);
  }, []);
  return ready && waited;
}
