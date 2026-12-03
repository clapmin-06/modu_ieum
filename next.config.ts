import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader:false,
  async headers(){
    return [{source:"/:path*",headers:[
      {key:"X-Content-Type-Options",value:"nosniff"},
      {key:"Referrer-Policy",value:"strict-origin-when-cross-origin"},
    ]},
    // Local admin runs on http://localhost, so the Kakao SDK would fetch its main script over plain HTTP,
    // which some networks intercept. Ask the browser to use HTTPS for those requests (localhost is exempt).
    {source:"/admin/:path*",headers:[{key:"Content-Security-Policy",value:"upgrade-insecure-requests"}]}];
  },
  outputFileTracingIncludes: {
    "/api/places": ["./data/phase1/sinchon-expansion/phase9/phase9_accessibility_evidence.json"],
    "/api/place-accessibility": ["./data/phase1/sinchon-expansion/phase9/phase9_accessibility_evidence.json"],
    "/api/network": ["./data/phase1/walk_network.geojson"],
    "/api/external-routes": [
      "./data/phase1/sinchon-expansion/phase5_5/pedestrian_nodes.geojson",
      "./data/phase1/sinchon-expansion/phase5_5/pedestrian_edges.geojson",
      "./data/phase1/sinchon-expansion/sinchon_osm_expanded.json",
      "./data/phase1/sinchon-expansion/phase12/accessibility_attribute_matching.json",
      "./data/phase1/sinchon-expansion/phase7/route_candidate_validation.json",
    ],
  },
};
export default config;
