import { join } from "node:path";
import { paths } from "../paths.ts";

/** What the MCP server is called, shared by the server itself and the Claude Desktop bundle. */
export const MCP_NAME = "tutorai";
export const MCP_TITLE = "TutorAI: Moodle and Piazza";
/** Set to "chatgpt" by the ChatGPT app's entry; Claude Desktop's launcher sets nothing (docs/rfc-mcp.md D11). */
export const MCP_CLIENT_ENV = "TUTORAI_MCP_CLIENT";
/** TutorAI's own folder for the bundle and for files on their way to being read. Never the data folder. */
export const mcpDir = () => join(paths().dir, "mcp");
/** `TUTORAI_MCP=off` turns the feature off whatever the setting says (docs/rfc-mcp.md D8). */
export const mcpAvailable = () => process.env.TUTORAI_MCP !== "off";
