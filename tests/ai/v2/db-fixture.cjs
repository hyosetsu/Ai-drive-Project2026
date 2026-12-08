'use strict';
const {EventEmitter}=require('node:events');
// Transaction metadata is separate from the data-query spy in older read tests.
exports.readClient=query=>{
  const client=new EventEmitter();
  client.release=()=>{};
  client.query=async(config,values)=>{
    const text=typeof config==='string'?config:config.text;
    values=typeof config==='string'?values:config.values;
    if(/^(BEGIN|COMMIT|ROLLBACK)/.test(text)||text.includes('set_config'))return {rows:[],rowCount:0};
    if(text.endsWith('FOR SHARE'))return {rows:[{id:values[0]}],rowCount:1};
    if(text.endsWith('FOR UPDATE'))return {rows:[],rowCount:0};
    const result=await query(text,values);
    return {rowCount:result.rows.length,...result};
  };
  return client;
};
