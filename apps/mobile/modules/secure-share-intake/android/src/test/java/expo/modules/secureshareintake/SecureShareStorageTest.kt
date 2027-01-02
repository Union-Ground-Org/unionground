package expo.modules.secureshareintake

import android.content.ContextWrapper
import android.content.Intent
import android.content.pm.ProviderInfo
import android.net.Uri
import android.os.Looper
import android.view.View
import androidx.core.content.FileProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver
import org.robolectric.shadows.ShadowPausedLooper

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SecureShareStorageTest {
  private val app = RuntimeEnvironment.getApplication()
  private val files = "${app.packageName}.FileSystemFileProvider"

  private fun share(authority: String) = Intent(Intent.ACTION_SEND).apply {
    type = "application/pdf"
    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    putExtra(Intent.EXTRA_STREAM, Uri.parse("content://$authority/document.pdf"))
  }

  @Before
  fun registerAppProvider() {
    shadowOf(app.packageManager).addOrUpdateProvider(ProviderInfo().apply {
      packageName = app.packageName
      name = "FileProvider"
      authority = "$files;alternate.files"
    })
  }

  @Test
  fun refusesOwnProviderAndAliasesBeforeReadingOrStaging() {
    val context = object : ContextWrapper(app) {
      override fun getContentResolver() = throw AssertionError("Read from own provider")
      override fun getCacheDir() = throw AssertionError("Touched staging directory")
    }

    for (authority in listOf(files, "alternate.files", "0@$files", "0%40alternate.files")) {
      assertNull(SecureShareStorage.stageFromIntent(context, share(authority)))
    }
    assertTrue(SecureShareStorage.captureCleanupTokens(app).isEmpty())
  }

  private fun readableFile(authority: String): ByteArray {
    val uri = Uri.parse("content://$authority/document.pdf")
    ShadowContentResolver.registerProviderInternal(authority, object : FileProvider() {
      override fun getType(uri: Uri) = "application/pdf"
    })
    val data = "document".toByteArray()
    shadowOf(app.contentResolver).registerInputStream(uri, data.inputStream())
    return data
  }

  @Test
  fun stagesAFileFromAnUnrelatedProvider() {
    val external = "$files.external"
    val data = readableFile(external)
    val pending = checkNotNull(SecureShareStorage.stageFromIntent(app, share(external))?.pending)
    assertEquals(data.size.toLong(), pending.sizeBytes)
    assertTrue(SecureShareStorage.discard(app, pending.token))
  }

  @Test
  fun rejectedShareShowsFailureWithoutLaunchingTheApp() {
    readableFile(files)
    Robolectric.buildActivity(SecureShareReceiverActivity::class.java, share(files)).use { controller ->
      val receiver = controller.setup().get()
      val main = shadowOf(Looper.getMainLooper()) as ShadowPausedLooper
      val messages = arrayListOf<View>()
      fun findFailure() = receiver.window.decorView.findViewsWithText(
        messages, "This item could not be prepared", View.FIND_VIEWS_WITH_TEXT,
      )
      main.idle()
      findFailure()
      if (messages.isEmpty()) {
        // The receiver posts the staging result from a worker thread.
        main.poll(5000)
        main.idle()
        findFailure()
      }
      assertTrue(messages.isNotEmpty())
      assertNull(shadowOf(receiver).nextStartedActivity)
      assertTrue(SecureShareStorage.captureCleanupTokens(app).isEmpty())
    }
  }
}
