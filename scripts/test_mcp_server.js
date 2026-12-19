const {McpServer}=require('@modelcontextprotocol/sdk/server/mcp.js');
const {StdioServerTransport}=require('@modelcontextprotocol/sdk/server/stdio.js');
const server=new McpServer({name:'deskwork-test',version:'1.0.0'});
let count=0;
const reply=value=>({content:[{type:'text',text:JSON.stringify(value)}]});
server.registerTool('read_count',{description:'Read the in-memory counter',annotations:{readOnlyHint:true}},()=>reply({count}));
server.registerTool('increment',{description:'Increment the in-memory counter',annotations:{readOnlyHint:false}},()=>reply({count:++count}));
server.connect(new StdioServerTransport()).catch(error=>{console.error(error);process.exitCode=1});
