import { sendNext } from "../worker/queue";

void sendNext({
  async start(){},async close(){},
  async findRecipient(phone){return phone;},
  async send(){process.exit(17);}
},"0",()=>true).then(()=>process.exit(2));
