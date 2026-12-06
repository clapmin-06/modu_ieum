import test from "node:test";
import assert from "node:assert/strict";
import { planRoute } from "../app/routing.ts";

const pt=(id,x)=>({id,kind:"node",name:id,position:[x,0],source:"t"});
const edge=(id,from,to,distance,highway)=>({id,from,to,distance,highway,tags:{},access:"yes",wheelchair:null,slope:null,source:"t"});
const network={points:[pt("a",0),pt("b",1),pt("c",2)],
  edges:[edge("s","a","c",20,"steps"),edge("p","a","b",30,"corridor"),edge("l","b","c",5,"elevator")]};
const ids=route=>route.primary.segments.map(s=>s.id).join(">");

test("preferElevator is a soft preference that beats a shorter staircase", () => {
  assert.equal(ids(planRoute(network,"a","c",{})),"s");
  assert.equal(ids(planRoute(network,"a","c",{preferElevator:true})),"p>l");
});
test("preferElevator still falls back to stairs when no elevator exists", () => {
  const stairsOnly={...network,edges:[network.edges[0]]};
  assert.equal(ids(planRoute(stairsOnly,"a","c",{preferElevator:true})),"s");
});
