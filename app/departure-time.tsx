"use client";

import { useState } from "react";

const pad = (n:number) => String(n).padStart(2,"0");
const dateText = (d:Date) => d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
const timeText = (d:Date) => pad(d.getHours())+":"+pad(d.getMinutes());

function nextWeekday() {
  const d = new Date();
  do d.setDate(d.getDate()+1); while (d.getDay()===0||d.getDay()===6);
  return dateText(d)+"T11:00";
}

type Props = { value:string; onChange(value:string):void };

// The date and time fields are left uncontrolled on purpose. A half-typed year reports an empty or
// out-of-range value, and feeding that back as `value` makes the browser wipe what is being typed.
// Only a complete, in-range pair is passed on; `reset` remounts the fields for the quick buttons.
export function DepartureTime({value,onChange}:Props) {
  const now = new Date();
  const min = dateText(now), max = (now.getFullYear()+1)+"-12-31";
  const [reset,setReset] = useState(0);
  const [date,time] = value ? value.split("T") : ["",""];
  const commit = (nextDate:string,nextTime:string) => {
    if (!nextDate||nextDate<min||nextDate>max)return;
    onChange(nextDate+"T"+(nextTime||timeText(now)));
  };
  const apply = (next:string) => {onChange(next);setReset(n=>n+1);};
  return <div className="departure" role="group" aria-label="출발 시각">
    <div className="departure-head">
      <strong>출발 시각</strong>
      <span className={value?"departure-state set":"departure-state"}>{value?"직접 지정":"지금 출발"}</span>
    </div>
    <div className="departure-fields" key={reset}>
      <label>날짜<input type="date" min={min} max={max} defaultValue={date}
        onChange={e=>commit(e.target.value,time)}/></label>
      <label>시각<input type="time" defaultValue={time}
        onChange={e=>{if(e.target.value&&date)commit(date,e.target.value);}}/></label>
    </div>
    <div className="departure-actions">
      <button type="button" onClick={()=>apply(nextWeekday())}>다음 평일 낮</button>
      <button type="button" disabled={!value} onClick={()=>apply("")}>지금으로</button>
    </div>
    <small>한국 시간 · 건물 출입 시간(요일·시각)에 따라 이용할 수 있는 경로가 달라집니다.</small>
  </div>;
}
