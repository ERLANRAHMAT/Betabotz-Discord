import config from "../config.js";

function getApiUrl(endpoint, params = {}) {
  if (!config.api.apiKey) {
    throw new Error("API_KEY_DANA is required for this maker.");
  }

  const baseUrl = config.api.baseUrl.replace(/\/+$/, "");
  const normalizedEndpoint = endpoint.replace(/^\/+/, "");
  const url = new URL(`${baseUrl}/${normalizedEndpoint}`);
  url.searchParams.set("apikey", config.api.apiKey);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  return url;
}

async function submitForm(endpoint, { fieldName, filename, contentType, buffer, params, timeout }) {
  const form = new FormData();
  form.append(
    fieldName,
    new Blob([buffer], { type: contentType }),
    filename,
  );

  const response = await fetch(getApiUrl(endpoint, params), {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(timeout),
  });
  const responseBuffer = Buffer.from(await response.arrayBuffer());
  const responseType = (
    response.headers.get("content-type") || ""
  ).toLowerCase();

  if (!response.ok) {
    throw new Error(
      getApiErrorMessage(responseBuffer, response.status),
    );
  }

  return { responseBuffer, responseType };
}

function getApiErrorMessage(buffer, status) {
  const fallback = `Maker API request failed with HTTP ${status}.`;
  const body = buffer.toString("utf8");
  try {
    const data = JSON.parse(body);
    return data.message || data.error || fallback;
  } catch {
    return body.trim().slice(0, 500) || fallback;
  }
}

export async function postMediaForm(endpoint, options) {
  const { responseBuffer, responseType } = await submitForm(endpoint, {
    ...options,
    timeout: options.timeout ?? 90_000,
  });

  if (
    responseType.includes("application/json") ||
    responseType.startsWith("text/")
  ) {
    throw new Error(getApiErrorMessage(responseBuffer, 200));
  }
  if (!responseBuffer.length) {
    throw new Error("Maker API returned an empty media response.");
  }

  return { buffer: responseBuffer, contentType: responseType };
}

export async function postJsonMedia(endpoint, body, params = {}) {
  const response = await fetch(getApiUrl(endpoint, params), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  const responseBuffer = Buffer.from(await response.arrayBuffer());
  const responseType = (
    response.headers.get("content-type") || ""
  ).toLowerCase();

  if (
    !response.ok ||
    responseType.includes("application/json") ||
    responseType.startsWith("text/")
  ) {
    throw new Error(
      getApiErrorMessage(responseBuffer, response.status),
    );
  }
  if (!responseBuffer.length) {
    throw new Error("Maker API returned an empty media response.");
  }
  return { buffer: responseBuffer, contentType: responseType };
}

export async function uploadApiImage(buffer, contentType, filename) {
  const { responseBuffer } = await submitForm("features/upload", {
    fieldName: "image",
    filename,
    contentType,
    buffer,
    timeout: 90_000,
  });

  let result;
  try {
    result = JSON.parse(responseBuffer.toString("utf8"));
  } catch (error) {
    throw new Error("The media upload API returned invalid JSON.", {
      cause: error,
    });
  }

  if (typeof result.url !== "string" || !result.url) {
    throw new Error(
      result.message || result.error || "The media upload API returned no URL.",
    );
  }
  return result.url;
}
