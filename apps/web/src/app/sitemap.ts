import type { MetadataRoute } from "next";
import { publicHomeUrl } from "../lib/public-discovery";

export default function sitemap(): MetadataRoute.Sitemap {
  const home = publicHomeUrl();
  return home ? [{ url: home }] : [];
}
