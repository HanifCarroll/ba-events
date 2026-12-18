import { writeFileSync } from "node:fs";

import register from "../../../scripts/publisher-investigator/tools.mjs";

const [output, action, data] = process.argv.slice(2);
let result;
register({
  registerTool(tool) {
    result = tool.execute("test", { action, data });
  },
});
const { content } = await result;
writeFileSync(output, JSON.stringify(content));
