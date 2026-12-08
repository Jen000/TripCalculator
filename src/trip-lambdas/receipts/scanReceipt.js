import { TextractClient, AnalyzeExpenseCommand } from "@aws-sdk/client-textract";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, parseJsonBody, withErrorHandling } from "./http.js";
import { parseExpenseResponse } from "./receiptParse.js";

const textract = new TextractClient({});

// Textract's synchronous API accepts JPEG/PNG up to 5 MB. The app downsizes
// photos before upload, so real requests are far smaller.
const MAX_BYTES = 5 * 1024 * 1024;

function detectImageType(bytes) {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  return null;
}

// POST /receipts/scan  { image: "<base64 JPEG or PNG>" }
// Reads the receipt and returns its line items and totals. The image is not
// stored anywhere.
export const handler = withErrorHandling("POST /receipts/scan", async (event) => {
  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const { image } = parseJsonBody(event, { required: true });
  if (typeof image !== "string" || !image) {
    return response(400, { message: "image is required" });
  }

  const bytes = Buffer.from(image.replace(/^data:[^;]+;base64,/, ""), "base64");
  if (bytes.length === 0) return response(400, { message: "image is empty" });
  if (bytes.length > MAX_BYTES) {
    return response(413, { message: "That image is too large. Please use one under 5 MB." });
  }
  if (!detectImageType(bytes)) {
    return response(415, { message: "Please upload a JPEG or PNG image." });
  }

  try {
    const result = await textract.send(new AnalyzeExpenseCommand({ Document: { Bytes: bytes } }));
    return response(200, { receipt: parseExpenseResponse(result) });
  } catch (err) {
    switch (err.name) {
      case "UnsupportedDocumentException":
      case "BadDocumentException":
      case "InvalidParameterException":
      case "DocumentTooLargeException":
        throw new HttpError(422, "Couldn't read that image. Try a sharper, well-lit photo, or enter the items by hand.");
      case "ThrottlingException":
      case "ProvisionedThroughputExceededException":
        throw new HttpError(429, "The receipt reader is busy. Please try again in a moment.");
      default:
        throw err;
    }
  }
});
