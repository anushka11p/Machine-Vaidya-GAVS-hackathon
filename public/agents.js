// Advice uses canonical server evidence; browsers cannot supply replacement measurements.
export async function requestLocalAdvice(incidentId,language,request=fetch) {
  const response=await request('/api/incidents/'+encodeURIComponent(incidentId)+'/advice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({language}),signal:AbortSignal.timeout(180000)});
  const result=await response.json();
  if(!response.ok||!['local_model','lyzr'].includes(result.advice?.source))throw new Error(result.error||'The AI did not return a usable proposal.');
  return result;
}
