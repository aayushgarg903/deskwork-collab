const fs=require('node:fs/promises');
const {createHash}=require('node:crypto');
const path=require('node:path');
const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
const {StdioClientTransport}=require('@modelcontextprotocol/sdk/client/stdio.js');

class McpManager {
  constructor(root){
    this.root=root;
    this.servers=new Map();
    this.tools=new Map();
  }
  status(){
    return [...this.servers.values()].map(({name,status,error})=>({
      name,status,error,tools:[...this.tools.values()].filter(tool=>tool.server===name)
    }));
  }
  reload(){
    if(!this.loading)this.loading=this.connectAll().finally(()=>{this.loading=null});
    return this.loading;
  }
  async connectAll(){
    const registry=JSON.parse(await fs.readFile(path.join(this.root,'mcp_servers.json'),'utf8'));
    const previous=[...this.servers.values()];
    this.servers.clear();
    this.tools.clear();
    await Promise.allSettled(previous.map(entry=>entry.client?.close()));
    await Promise.all(Object.entries(registry.mcpServers).map(([name,config])=>this.connect(name,config)));
    return this.status();
  }
  async connect(name,config){
    const entry={name,status:config.enabled?'Connecting':'Disabled'};
    this.servers.set(name,entry);
    if(!config.enabled)return;
    const fail=error=>{
      entry.status='Error';
      entry.error=String(error.message||error).slice(0,300);
      for(const [id,tool] of this.tools)if(tool.server===name)this.tools.delete(id);
    };
    try{
      if(!name||name.includes(':')||typeof config.command!=='string')throw Error('Invalid registry entry');
      const transport=new StdioClientTransport({command:config.command,args:config.args||[],
        env:config.env||{},cwd:this.root,stderr:'ignore'});
      const client=new Client({name:'Deskwork',version:'1.0.0'});
      entry.client=client;
      client.onclose=()=>fail(Error('Connection closed'));
      client.onerror=fail;
      await client.connect(transport,{timeout:8000});
      let cursor;
      do{
        const page=await client.listTools({cursor},{timeout:8000});
        for(const tool of page.tools){
          const id='mcp:'+name+':'+tool.name;
          this.tools.set(id,{id,server:name,name:tool.name,description:tool.description,
            readOnly:tool.annotations?.readOnlyHint===true,inputSchema:tool.inputSchema,
            revision:createHash('sha256').update(JSON.stringify([config,tool])).digest('hex')});
        }
        cursor=page.nextCursor;
      }while(cursor);
      if(entry.status!=='Error')entry.status='Connected';
    }catch(error){await entry.client?.close().catch(()=>{});fail(error)}
  }
  async invoke(tool,args){
    const entry=this.servers.get(tool.server);
    if(entry?.status!=='Connected'||this.tools.get(tool.id)!==tool)throw Error('MCP tool disconnected or changed');
    const reply=await entry.client.callTool({name:tool.name,arguments:args},undefined,{timeout:60000});
    if(reply.isError)throw Error(JSON.stringify(reply.content).slice(0,1000));
    return JSON.stringify(reply).slice(0,12000);
  }
}
module.exports=McpManager;

