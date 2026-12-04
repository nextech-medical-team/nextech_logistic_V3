// Paris business time, including summer/winter clock changes. The 07:00
// snapshot persists through observations, so restarts cannot restart the day.
export function dailyTrackingWindow(now=new Date()){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(now).map(p=>[p.type,p.value]));
 const date=`${parts.year}-${parts.month}-${parts.day}`;
 const probe=new Date(`${date}T07:00:00Z`);
 const parisHour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',hour:'2-digit',hourCycle:'h23'}).format(probe));
 const cutoff=new Date(probe.getTime()-(parisHour-7)*3600000).toISOString();
 return {due:now.getTime()>=Date.parse(cutoff),cutoff};
}
