package com.jono.storyatlas

import android.annotation.SuppressLint
import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * Story Atlas (the page on GitHub Pages) as an app that follows your audiobook. While it's on screen it asks
 * the Media app every few seconds which book is being read and how far in, and hands that to the page
 * (atlasListen in src/follow.js), which does the rest. The position is never sent to a server.
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private var loaded = false
    private var triedCache = false
    private var resumeFollowing = false
    private var leftAt = 0L
    private var pickFile: ValueCallback<Array<Uri>>? = null

    private val poll: Runnable = object : Runnable {
        override fun run() {
            tellPage()
            main.postDelayed(this, POLL_MS)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        web.setBackgroundColor(getColor(R.color.paper))
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true // places, pictures and added books live here
            allowFileAccess = false
            allowContentAccess = false
        }
        web.webViewClient = Client()
        web.webChromeClient = Chrome()
        setContentView(web)
        web.loadUrl(PAGE)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // "Open in Story Atlas" in the Media app: go back to following, even if it was paused.
        if (intent.getBooleanExtra("follow", false)) resumeFollowing = true
    }

    override fun onStart() {
        super.onStart()
        if (leftAt > 0L && SystemClock.elapsedRealtime() - leftAt > AWAY_MS) resumeFollowing = true
        main.post(poll)
    }

    override fun onStop() {
        main.removeCallbacks(poll)
        leftAt = SystemClock.elapsedRealtime()
        super.onStop()
    }

    override fun onDestroy() {
        worker.shutdown()
        web.destroy()
        super.onDestroy()
    }

    /** Back closes an open sheet first, then leaves the app without closing it. */
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        web.evaluateJavascript(
            "(() => { const s = document.querySelector('#sheet'); if (!s || s.hidden) return false; closeSheet(); return true; })()",
        ) { closed -> if (closed != "true") moveTaskToBack(true) }
    }

    private fun tellPage() {
        if (!loaded || worker.isShutdown) return
        worker.execute {
            val payload = reading()
            main.post {
                if (isDestroyed || !loaded) return@post
                payload.put("resume", resumeFollowing)
                resumeFollowing = false
                // JSON is a valid script literal once these two separators are escaped.
                val js = payload.toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
                web.evaluateJavascript("window.atlasListen && atlasListen($js)", null)
            }
        }
    }

    /** What the Media app says is being read; see ReadingProvider in jonomf/media-widget. */
    private fun reading(): JSONObject = try {
        val json = contentResolver.call(Uri.parse(MEDIA), "reading", null, null)?.getString("json")
        if (json != null) JSONObject(json) else noMedia()
    } catch (_: Exception) { // not installed, or a build from before it could share this
        noMedia()
    }

    private fun noMedia() = JSONObject().put("status", "nomedia").put("books", JSONArray())

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (request.url.toString().startsWith(PAGE)) return false
            if (request.url.scheme == "https") {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, request.url))
                } catch (_: Exception) {
                }
            }
            return true
        }

        override fun onPageFinished(view: WebView, url: String) {
            loaded = url.startsWith(PAGE)
            tellPage()
        }

        /** Offline: use the copy from last time; if there is none, say so. */
        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            loaded = false
            if (!triedCache) {
                triedCache = true
                view.settings.cacheMode = WebSettings.LOAD_CACHE_ELSE_NETWORK
                view.post { view.loadUrl(PAGE) }
            } else {
                triedCache = false
                view.settings.cacheMode = WebSettings.LOAD_DEFAULT
                val html = "<meta name='viewport' content='width=device-width'><body style='font:16px sans-serif;padding:32px;" +
                    "background:Canvas;color:CanvasText;color-scheme:light dark'>Story Atlas needs the internet the first time it opens. " +
                    "<p><a href='$PAGE'>Try again</a></p>"
                view.post { view.loadDataWithBaseURL(null, html, "text/html", "utf-8", null) }
            }
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(
            view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams,
        ): Boolean {
            pickFile?.onReceiveValue(null)
            pickFile = callback
            return try {
                @Suppress("DEPRECATION")
                startActivityForResult(params.createIntent(), PICK)
                true
            } catch (_: Exception) {
                pickFile = null
                false
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != PICK) return
        pickFile?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
        pickFile = null
    }

    private companion object {
        const val PAGE = "https://jonomf.github.io/story-atlas/"
        const val MEDIA = "content://com.jono.audiobookwidget.reading"
        const val POLL_MS = 5_000L
        const val AWAY_MS = 10 * 60_000L
        const val PICK = 1
    }
}

/** The Widget Updater finds this app through this receiver. The page updates itself, so there's no symbol to show. */
class UpdateStatusReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) = Unit
}
