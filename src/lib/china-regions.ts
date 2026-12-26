import chinaRegionsJson from './china-regions.json';

/**
 * 全国 34 个省级行政区（31 个内地省/直辖市/自治区 + 香港/澳门/台湾）
 * 省 -> 市 -> 区县（含不设区地级市的镇街、省/自治区直辖县级行政区划）
 */
export const REGION_OPTIONS: Record<string, Record<string, string[]>> = chinaRegionsJson;

export const PROVINCE_LIST: readonly string[] = Object.keys(REGION_OPTIONS);

const SKIP_CITY_KEYS = new Set(['省直辖县级行政区划', '自治区直辖县级行政区划']);

export function getCitiesByProvince(province?: string | null): string[] {
  if (!province) return [];
  return Object.keys(REGION_OPTIONS[province] ?? {});
}

export function getDistrictsByCity(province?: string | null, city?: string | null): string[] {
  if (!province || !city) return [];
  return REGION_OPTIONS[province]?.[city] ?? [];
}

/** 地级市/自治州/地区/盟 -> 所属省份 */
export const CITY_TO_PROVINCE: Record<string, string> = {};

/** 区县/县级市 -> 可能归属的（省、市）列表，用于消歧同名区县（如鼓楼区/朝阳区） */
export const DISTRICT_CANDIDATES: Record<string, Array<{ province: string; city: string }>> = {};

for (const [province, cities] of Object.entries(REGION_OPTIONS)) {
  for (const [city, districts] of Object.entries(cities)) {
    if (!SKIP_CITY_KEYS.has(city) && !CITY_TO_PROVINCE[city]) {
      CITY_TO_PROVINCE[city] = province;
    }
    for (const district of districts) {
      if (!DISTRICT_CANDIDATES[district]) {
        DISTRICT_CANDIDATES[district] = [];
      }
      DISTRICT_CANDIDATES[district].push({ province, city });
    }
  }
}
