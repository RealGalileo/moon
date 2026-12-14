import type { Locale } from "../match/card";

/** 危机援助资源的地区，以及浏览器端也要用的类型（不依赖 CSV 解析）。 */
export const REGIONS = ["cn", "tw", "hk", "intl"] as const;
export type Region = (typeof REGIONS)[number];

/** 界面语言对应的默认地区；用户可以在危机卡片上切换。 */
export const DEFAULT_REGION: Record<Locale, Region> = {
  "zh-Hans": "cn",
  "zh-Hant": "tw",
  en: "intl",
};

/** 显示给用户的一条资源，已按语言挑好字段。 */
export interface CrisisResource {
  name: string;
  /** 没有电话的（例如全球热线目录）只给网址。 */
  phone: string | null;
  hours: string | null;
  url: string | null;
}

export type CrisisResources = Record<Region, CrisisResource[]>;
