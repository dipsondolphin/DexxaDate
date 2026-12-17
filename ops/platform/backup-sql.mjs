export function snapshotPrefix(snapshot){
 if(snapshot!==undefined&&!/^[A-Fa-f0-9]{8}-[A-Fa-f0-9]{8}-\d+$/.test(snapshot))throw Error('Invalid exported snapshot');
 return "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"+(snapshot?"SET TRANSACTION SNAPSHOT '"+snapshot+"';":'')+"SET TIME ZONE 'UTC';";
}
export function fingerprintSelect(tables){
 if(!tables.length||tables.length>200||tables.some(name=>!/^[_a-zA-Z][_a-zA-Z0-9]{0,62}$/.test(name)))throw Error('Unexpected platform table list');
 return tables.map(table=>`SELECT json_build_object('table','${table}','rows',count(*)::text,'digest',encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex'),'' ORDER BY encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex')),''),'UTF8')),'hex')) FROM public."${table}" t`).join(' UNION ALL ');
}
