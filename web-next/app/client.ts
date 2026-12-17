export async function api<T=any>(path:string,body?:unknown):Promise<T>{
  const response=await fetch('/api/'+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),cache:'no-store'});
  const result=await response.json();if(!response.ok)throw Object.assign(new Error(result?.message??'Please try again shortly'),{status:response.status});return result;
}
