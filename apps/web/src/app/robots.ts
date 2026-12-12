import type { MetadataRoute } from "next";
import { publicHomeUrl } from "../lib/public-discovery";

export default function robots(): MetadataRoute.Robots {
  const home = publicHomeUrl();
  return {
    // Do not disallow the app pages: crawlers need to retrieve their noindex directive.
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
    ...(home ? { sitemap: new URL("sitemap.xml", home).href } : {}),
  };
}
