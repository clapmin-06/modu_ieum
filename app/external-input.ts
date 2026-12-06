import type { Position } from "./network";
import type { WheelchairMode } from "./wheelchair";
import type { ExternalSearchInput, RouteEndpoint } from "./external-route-types";
import {endpointTypes} from "./outdoor-routing.ts";

export function providerMapPoint([longitude,latitude]: Position): [number,number] {
  return [latitude,longitude];
}

const record = (value:unknown): value is Record<string,unknown> => !!value && typeof value==="object" && !Array.isArray(value);
function endpoint(value:unknown): RouteEndpoint|null {
  if(!record(value)||!Array.isArray(value.position)||value.position.length!==2)return null;
  const [longitude,latitude]=value.position;
  if(typeof longitude!=="number"||typeof latitude!=="number"||
      !Number.isFinite(longitude)||!Number.isFinite(latitude)||
      longitude<126.89||longitude>126.99||latitude<37.52||latitude>37.61)return null;
  const id=value.entranceId;
  if(id!==undefined&&(typeof id!=="string"||!/^\d{1,16}$/.test(id)))return null;
  const placeId=value.placeId;
  if(placeId!==undefined&&(typeof placeId!=="string"||!/^[a-zA-Z0-9:_-]{1,100}$/.test(placeId)))return null;
  const type=endpointTypes.find(item=>item===value.type);
  if(value.type!==undefined&&!type)return null;
  if(type==="OUTDOOR_POINT"&&id)return null;
  return {position:[longitude,latitude],entranceId:id,placeId,type};
}

export function parseExternalSearch(value:unknown): ExternalSearchInput|null {
  if(!record(value))return null;
  const origin=endpoint(value.origin), destination=endpoint(value.destination);
  if(!origin||!destination||(origin.position[0]===destination.position[0]&&origin.position[1]===destination.position[1]))return null;
  for(const key of ["wheelchair","avoidSteps","verifiedOnly","localOnly","allowApproach","allowDetour","walkingAid","preferElevator"])
    if(value[key]!==undefined&&typeof value[key]!=="boolean")return null;
  const mode=value.wheelchairMode;
  if(mode!==undefined&&(typeof mode!=="string"||!["verified","balanced","uncertainty_minimized","distance_first"].includes(mode)))return null;
  if((value.verifiedOnly||mode==="verified")&&!value.wheelchair)return null;
  const limit = (key:string,maximum:number) => {
    const v=value[key];
    if(v===undefined)return undefined;
    return typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=maximum?v:null;
  };
  const maxSlope=limit("maxSlope",100),maxDistance=limit("maxDistance",30000);
  const maxKerbMeters=limit("maxKerbMeters",10),minWidthMeters=limit("minWidthMeters",50);
  const departAt=value.departAt;
  if(departAt!==undefined&&(typeof departAt!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(departAt)||
    !Number.isFinite(Date.parse(departAt+":00+09:00"))))return null;
  const wheelchairType=value.wheelchairType;
  if(wheelchairType!==undefined&&wheelchairType!=="manual"&&wheelchairType!=="powered")return null;
  if(maxKerbMeters===null||minWidthMeters===null)return null;
  if(maxSlope===null||maxDistance===null)return null;
  return {origin,destination,wheelchair:value.wheelchair===true,avoidSteps:value.avoidSteps===true,
    verifiedOnly:value.verifiedOnly===true||mode==="verified",localOnly:value.localOnly===true,allowApproach:value.allowApproach===true,
    allowDetour:value.allowDetour as boolean|undefined,walkingAid:value.walkingAid as boolean|undefined,preferElevator:value.preferElevator===true,departAt,
    wheelchairMode:mode as WheelchairMode|undefined,maxSlope,maxDistance,maxKerbMeters,minWidthMeters,wheelchairType};
}
