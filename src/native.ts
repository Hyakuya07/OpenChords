// The Android side: see android/app/src/main/java/app/guitarguide.
import { Capacitor, registerPlugin } from "@capacitor/core";

const native = registerPlugin<{ keepAwake(o: { on: boolean }): Promise<void> }>("GuitarGuide");

/** The phone only plays songs; working them out happens on a computer. */
export const isPhone = Capacitor.isNativePlatform() || (!!import.meta.env.VITE_E2E && new URLSearchParams(location.search).has("phone"));

/** Keep the screen on while playing. */
export function keepAwake(on: boolean): void {
  if (Capacitor.isNativePlatform()) void native.keepAwake({ on }).catch(() => {});
}
