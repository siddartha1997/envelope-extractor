/**
 * Scales a base64 or source image URL down to a maximum dimension
 * to prevent deep outbound connection timeouts (HeadersTimeoutError)
 * and speed up Gemini response times significantly.
 */
export function resizeImage(dataUrl: string, maxDim: number = 800): Promise<string> {
  return new Promise((resolve) => {
    // If it's not a data URL or base64, return directly
    if (!dataUrl || !dataUrl.startsWith("data:")) {
      resolve(dataUrl);
      return;
    }

    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      let width = img.width;
      let height = img.height;

      if (width <= maxDim && height <= maxDim) {
        resolve(dataUrl);
        return;
      }

      // Calculate perfect aspect ratio scaling
      if (width > height) {
        if (width > maxDim) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        }
      } else {
        if (height > maxDim) {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height);
        try {
          const optimizedUrl = canvas.toDataURL("image/jpeg", 0.85);
          resolve(optimizedUrl);
        } catch (e) {
          console.warn("Canvas export failed because of tainted canvas. Using fallback.", e);
          resolve(dataUrl);
        }
      } else {
        resolve(dataUrl);
      }
    };
    img.onerror = () => {
      resolve(dataUrl);
    };
    img.src = dataUrl;
  });
}
