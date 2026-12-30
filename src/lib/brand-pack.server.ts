/** The finished logos of the company, ready to go into the brand kit. */

import appIcon from "@/assets/brand-pack/app-icon.svg?raw";
import butterfly from "@/assets/brand-pack/butterfly-only.svg?raw";
import horizontalWhite from "@/assets/brand-pack/logo-horizontal-white.svg?raw";
import horizontal from "@/assets/brand-pack/logo-horizontal.svg?raw";
import mainWhite from "@/assets/brand-pack/logo-main-white.svg?raw";
import main from "@/assets/brand-pack/logo-main.svg?raw";
import oneColour from "@/assets/brand-pack/logo-one-color-green.svg?raw";

/** The main logo goes in last: the newest one stands first and is used for "Check a design". */
export const PACK_LOGOS: readonly { name: string; svg: string }[] = [
  { name: "App icon", svg: appIcon },
  { name: "Butterfly only", svg: butterfly },
  { name: "Logo, one colour green", svg: oneColour },
  { name: "Logo, horizontal, white", svg: horizontalWhite },
  { name: "Logo, main, white", svg: mainWhite },
  { name: "Logo, horizontal", svg: horizontal },
  { name: "Logo, main", svg: main },
];
