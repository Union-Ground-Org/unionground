// Android's HTTP library (OkHttp, under React Native's fetch and expo/fetch)
// sends a request again by itself when its connection breaks before the answer.
// The server may already have saved the first one, so one tap opened two cases
// (BUG-UNIONGROUND-ANDROID-SENDS-A-WRITE-TWICE-WHEN-THE-ANSWER-IS-LOST-20261224).
// OkHttp leaves a request alone when its body says it can be sent once. This
// says so for every write. Reads are still sent again, and so is a write that
// never left the phone because an address could not be reached; turning off
// retryOnConnectionFailure would have stopped both. A write that a closing
// HTTP/2 connection turned away is no longer repeated either; the app reports
// it as not confirmed.
const { withMainApplication } = require('expo/config-plugins');

const ANCHOR = '    super.onCreate()\n';
// The factory also serves the clients that React Native builds without a disk
// cache (images, sockets). They share the one cache: two on a folder break it.
const FACTORY = `${ANCHOR}    val httpCache = OkHttpClientProvider.createClientBuilder(this).build().cache
    OkHttpClientProvider.setOkHttpClientFactory {
      OkHttpClientProvider.createClientBuilder().cache(httpCache).addInterceptor(SendWritesOnce).build()
    }
`;
const IMPORT_ANCHOR = 'import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint\n';
const IMPORTS = `${IMPORT_ANCHOR}import com.facebook.react.modules.network.OkHttpClientProvider
`;
// Reads whose names do not say so. Each is named in full, never by its start: a
// later preview_ or civic_ function could write. androidSendWritesOnce.test.ts
// proves that none of them writes and finds a new one the phone calls.
const OTHER_READS = [
  'can_write_assigned_steward_case_files',
  'casework_desk_case_details',
  'cosign_invite_preview',
  'open_case_notice',
  'preview_bulk_role_changes',
  'preview_chapter_group_move',
  'preview_member_offboarding',
  'preview_pulse_chart',
  'pulse_chart_options',
  'resolve_chapter_channel_push',
];
const INTERCEPTOR = `
/** Added by plugins/with-android-send-writes-once.js. */
internal object SendWritesOnce : okhttp3.Interceptor {
  // Supabase functions are all called with POST. These names read; the few that
  // also keep a figure bear a second call (androidSendWritesOnce.test.ts).
  private val READ = Regex("/rest/v1/rpc/((casework_)?(count|get|list|read|search)_[a-z0-9_]+|${OTHER_READS.join('|')})")

  override fun intercept(chain: okhttp3.Interceptor.Chain): okhttp3.Response {
    val request = chain.request()
    // GET and HEAD have no body. Neither has a bare DELETE, which ends the same sent twice.
    val body = request.body
    if (body == null || READ.matches(request.url.encodedPath)) return chain.proceed(request)
    return chain.proceed(request.newBuilder().method(request.method, OnceBody(body)).build())
  }

  private class OnceBody(private val body: okhttp3.RequestBody) : okhttp3.RequestBody() {
    override fun contentType() = body.contentType()
    override fun contentLength() = body.contentLength()
    override fun isOneShot() = true
    override fun writeTo(sink: okio.BufferedSink) = body.writeTo(sink)
  }
}
`;

function sendWritesOnce(source) {
  if (source.includes(INTERCEPTOR) && source.includes(FACTORY) && source.includes(IMPORTS)) return source;
  if (source.includes('OkHttpClientProvider') || source.includes('SendWritesOnce')
    || source.split(ANCHOR).length !== 2 || source.split(IMPORT_ANCHOR).length !== 2) {
    throw new Error('Android writes sent once: the generated MainApplication.kt changed.');
  }
  return source.replace(IMPORT_ANCHOR, IMPORTS).replace(ANCHOR, FACTORY) + INTERCEPTOR;
}

function withAndroidSendWritesOnce(config) {
  return withMainApplication(config, (modConfig) => {
    modConfig.modResults.contents = sendWritesOnce(modConfig.modResults.contents);
    return modConfig;
  });
}

module.exports = withAndroidSendWritesOnce;
module.exports.sendWritesOnce = sendWritesOnce;
module.exports.INTERCEPTOR = INTERCEPTOR;
module.exports.OTHER_READS = OTHER_READS;
