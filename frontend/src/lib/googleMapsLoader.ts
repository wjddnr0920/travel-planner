import { Loader } from "@googlemaps/js-api-loader";

let cachedLoader: Loader | null = null;
let cachedApiKey = "";

export function getGoogleMapsLoader(apiKey: string): Loader {
  if (!cachedLoader || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedLoader = new Loader({
      apiKey,
      version: "weekly",
      libraries: ["places"]
    });
  }

  return cachedLoader;
}
