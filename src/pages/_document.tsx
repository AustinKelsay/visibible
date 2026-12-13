import { Head, Html, Main, NextScript, type DocumentContext, type DocumentProps } from "next/document";

// Every browser in Next 16's support matrix implements ES modules. The legacy
// noModule file goes unused on all of them. Keep the regular runtime and polyfills.
class ReaderHead extends Head {
  override getPolyfillScripts() { return []; }
  override getScripts(files: Parameters<Head["getScripts"]>[0]) {
    const scripts = super.getScripts(files);
    // In development Next serves the middleware manifest as JSON and fetches it separately.
    return process.env.NODE_ENV === "development"
      ? scripts.filter(script => !String(script.props.src).endsWith("/_clientMiddlewareManifest.js"))
      : scripts;
  }
}

// Let the browser request the render-blocking stylesheet as soon as the headers arrive.
// Use Next's current build URL so the hint and the cacheable stylesheet share one request.
export default function Document({ buildManifest, assetPrefix = "", cssAssetQueryString, res }: DocumentProps & Pick<DocumentContext, "res">) {
  const css = buildManifest.pages["/_app"]?.find(file => file.endsWith(".css"));
  if (css && res && !res.hasHeader("Link")) {
    res.setHeader("Link", `<${assetPrefix}/_next/${css}${cssAssetQueryString}>; rel=preload; as=style`);
  }
  return <Html lang="en"><ReaderHead /><body><Main /><NextScript /></body></Html>;
}

Document.getInitialProps = async (ctx: DocumentContext) => ({
  ...await ctx.defaultGetInitialProps(ctx),
  res: ctx.res,
});
