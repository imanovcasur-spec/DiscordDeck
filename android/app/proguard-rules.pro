# Keep JavaScript bridge methods exposed to Android WebView.
-keepclassmembers class com.discorddeck.app.MainActivity$AndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
