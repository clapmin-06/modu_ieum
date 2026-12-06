"use client";

import { routeFailures, type Conditions } from "./mobility-chat";
import { wheelchairModes, type WheelchairMode } from "./wheelchair";
import type { planRoute } from "./routing";
import { routeSources } from "./travel-state";

type Props = {
  canCalculate:boolean; calculating:boolean;
  conditions:Conditions; profile:"solo"|"accompanied"; question?:string;
  result?:ReturnType<typeof planRoute>;
  onConditions(patch:Partial<Conditions>):void; onProfile(profile:Props["profile"]):void;
  onCalculate():void;
  departAt:string; onDepartAt(value:string):void;
};

export function RouteControls(props:Props) {
  const {conditions,result}=props;
  return <div className="route-form">
    <form className="route-form route-inputs" onSubmit={event=>{event.preventDefault();props.onCalculate();}}>
      <fieldset>
        <legend>이동 조건</legend>
        <label className="profile-choice">편집할 이동 방식
          <select value={props.profile} onChange={e=>props.onProfile(e.target.value==="accompanied"?"accompanied":"solo")}>
            <option value="solo">일반 이동 (혼자)</option><option value="accompanied">동행 이동</option>
          </select>
        </label>
        {conditions.wheelchair===true&&<label className="profile-choice">휠체어 경로 모드
          <select value={conditions.wheelchairMode??"balanced"} onChange={e=>props.onConditions({wheelchairMode:e.target.value as WheelchairMode})}>
            {Object.entries(wheelchairModes).map(([id,mode])=><option key={id} value={id}>{mode.label}</option>)}
          </select>
        </label>}
        {conditions.wheelchair===true&&<label className="profile-choice">휠체어 유형
          <select value={conditions.wheelchairType??""} onChange={e=>props.onConditions({wheelchairType:
            e.target.value==="manual"||e.target.value==="powered"?e.target.value:null})}>
            <option value="">선택 안 함</option><option value="manual">수동</option><option value="powered">전동</option>
          </select>
        </label>}
        <div className="route-options">
          <label><input type="checkbox" checked={conditions.wheelchair===true} onChange={e=>props.onConditions({wheelchair:e.target.checked})}/> 휠체어 이용</label>
          <label><input type="checkbox" checked={conditions.walkingAid===true}
            onChange={e=>props.onConditions({walkingAid:e.target.checked})}/> 보행 보조기구 이용</label>
          {conditions.wheelchair===true&&<label><input type="checkbox" checked={conditions.allowDetour===false}
            onChange={e=>props.onConditions({allowDetour:e.target.checked?false:null})}/> 같은 등급 최단 후보 대비 15% 이내만</label>}
          <label><input type="checkbox" disabled={conditions.wheelchair===true} checked={conditions.wheelchair!==true&&conditions.avoidSteps!==true}
            onChange={e=>props.onConditions({avoidSteps:!e.target.checked})}/> 계단 허용</label>
          <label><input type="checkbox" checked={conditions.preferElevator===true}
            onChange={e=>props.onConditions({preferElevator:e.target.checked?true:null})}/> 엘리베이터 포함 희망</label>
          <label>최대 경사 (%)<input type="number" min="0" step="any" placeholder="제한 없음" value={conditions.maxSlope??""}
            onChange={e=>props.onConditions({maxSlope:e.target.value===""?null:Number(e.target.value),avoidSteep:e.target.value===""?null:true})}/></label>
          {conditions.wheelchair===true&&<>
            <label>최대 단차 (cm)<input type="number" min="0" step="any" value={conditions.maxKerbMeters==null?"":Number((conditions.maxKerbMeters*100).toFixed(5))}
              placeholder="제한 없음" onChange={e=>props.onConditions({maxKerbMeters:e.target.value===""?null:Number(e.target.value)/100})}/></label>
            <label>최소 통과 폭 (cm)<input type="number" min="0" step="any" value={conditions.minWidthMeters==null?"":Number((conditions.minWidthMeters*100).toFixed(5))}
              placeholder="제한 없음" onChange={e=>props.onConditions({minWidthMeters:e.target.value===""?null:Number(e.target.value)/100})}/></label>
          </>}
          <label>최대 이동 거리 (m)<input type="number" min="0" step="any" placeholder="제한 없음" value={conditions.maxDistance??""}
            onChange={e=>props.onConditions({maxDistance:e.target.value===""?null:Number(e.target.value)})}/></label>
        </div>
        <div className="route-options">
          <label>출발 시각 (한국 시간)<input type="datetime-local" value={props.departAt}
            onChange={e=>props.onDepartAt(e.target.value)}/></label>
          {props.departAt&&<button type="button" className="chat-recalculate" onClick={()=>props.onDepartAt("")}>지금 출발로 되돌리기</button>}
          <small>건물 출입 시간(요일·시각)에 따라 이용할 수 있는 경로가 달라집니다. 비워 두면 현재 시각입니다.</small>
        </div>
        {conditions.avoidSteep===true&&conditions.maxSlope===null&&
          <button type="button" className="chat-recalculate" onClick={()=>props.onConditions({avoidSteep:false})}>경사 수치 제한 없이 계산</button>}
      </fieldset>
      <button className="find-route" disabled={!props.canCalculate||props.calculating}>
        {props.calculating?"경로 계산 중":"경로 계산"}
      </button>
    </form>
    <section aria-labelledby="route-results-title">
      <h3 id="route-results-title" tabIndex={-1}>경로 안내</h3>
      {result?.primary ? <div className="route-card" role="status">
        <strong>추천 경로 · {(result.primary.distance/1000).toFixed(2)}km · 약 {Math.ceil(result.primary.seconds/60)}분</strong>
        <span>예상 시간 · {result.primary.level==="candidate"?"접근성 미확인 구간 포함":"지도 기록 기준"}</span>
        <details className="route-provenance"><summary>데이터 출처</summary>
          <ul>{routeSources(result.primary.segments).map(item=><li key={item.source}>{item.source}</li>)}</ul>
        </details>
      </div> : (result?.reason||props.question)&&<p className="route-note" role="status">
        {result?.reason?routeFailures[result.reason]:props.question}
      </p>}
    </section>
  </div>;
}
