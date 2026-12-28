package com.discorddeck.app

import android.Manifest
import android.app.Activity
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.UUID

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private var bluetoothSocket: BluetoothSocket? = null
    private val sppUuid: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
    private val sppFallbackChannel = 4
    private val socketLock = Any()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.statusBarColor = android.graphics.Color.rgb(30, 31, 34)
        window.navigationBarColor = android.graphics.Color.rgb(30, 31, 34)
        requestBluetoothConnectPermissionIfNeeded()

        webView = WebView(this)
        webView.setBackgroundColor(android.graphics.Color.rgb(30, 31, 34))
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.allowFileAccess = true
        webView.settings.allowContentAccess = true
        webView.settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        webView.webViewClient = WebViewClient()
        webView.webChromeClient = WebChromeClient()
        webView.addJavascriptInterface(AndroidBridge(), "AndroidBridge")
        setContentView(webView)
        webView.loadUrl("file:///android_asset/index.html")
    }

    private fun requestBluetoothConnectPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val missing = arrayOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN)
                .filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
            if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), 401)
        }
    }

    private fun bluetoothAdapter(): BluetoothAdapter? {
        val manager = getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        return manager?.adapter
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun showToast(message: String) {
            runOnUiThread { Toast.makeText(this@MainActivity, message.take(140), Toast.LENGTH_SHORT).show() }
        }

        @JavascriptInterface
        fun vibrate(durationMs: Int) {
            val duration = durationMs.coerceIn(1, 300)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val manager = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                    manager.defaultVibrator.vibrate(VibrationEffect.createOneShot(duration.toLong(), VibrationEffect.DEFAULT_AMPLITUDE))
                } else {
                    @Suppress("DEPRECATION")
                    val vibrator = getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        vibrator.vibrate(VibrationEffect.createOneShot(duration.toLong(), VibrationEffect.DEFAULT_AMPLITUDE))
                    } else {
                        @Suppress("DEPRECATION")
                        vibrator.vibrate(duration.toLong())
                    }
                }
            } catch (_: Exception) { }
        }

        @JavascriptInterface
        fun requestBluetoothPermission(): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
            val granted = checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED &&
                checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED
            if (granted) return true
            runOnUiThread { requestBluetoothConnectPermissionIfNeeded() }
            return false
        }

        @JavascriptInterface
        fun getPairedDevices(): String {
            return try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !requestBluetoothPermission()) return "[]"
                val adapter = bluetoothAdapter() ?: return "[]"
                val list = JSONArray()
                adapter.bondedDevices.sortedBy { it.name ?: it.address }.forEach { device ->
                    list.put(JSONObject().put("name", device.name ?: "Bluetooth device").put("address", device.address))
                }
                list.toString()
            } catch (_: SecurityException) { "[]" }
        }

        @JavascriptInterface
        fun connectBluetooth(address: String): Boolean {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !requestBluetoothPermission()) {
                requestBluetoothPermission()
                return false
            }
            return try {
                val adapter = bluetoothAdapter() ?: return false
                val device: BluetoothDevice = adapter.getRemoteDevice(address)
                adapter.cancelDiscovery()
                disconnectSocket()
                var connectedSocket: BluetoothSocket? = null
                try {
                    val candidate = device.createRfcommSocketToServiceRecord(sppUuid)
                    candidate.connect()
                    connectedSocket = candidate
                } catch (first: Exception) {
                    try {
                        val method = device.javaClass.getMethod("createRfcommSocket", Int::class.javaPrimitiveType!!)
                        val candidate = method.invoke(device, sppFallbackChannel) as BluetoothSocket
                        candidate.connect()
                        connectedSocket = candidate
                    } catch (second: Exception) {
                        first.addSuppressed(second)
                        throw first
                    }
                }
                synchronized(socketLock) { bluetoothSocket = connectedSocket }
                true
            } catch (_: Exception) {
                disconnectSocket()
                false
            }
        }

        @JavascriptInterface
        fun sendBluetooth(jsonLine: String): String {
            return try {
                val payload = jsonLine.trim()
                if (payload.length > 16_384) throw IOException("Command too large")
                JSONObject(payload) // Validate that only JSON objects are sent.
                synchronized(socketLock) {
                    val socket = bluetoothSocket ?: throw IOException("Bluetooth is not connected")
                    socket.outputStream.write((payload + "\n").toByteArray(Charsets.UTF_8))
                    socket.outputStream.flush()
                }
                JSONObject().put("ok", true).toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "Bluetooth write failed").toString()
            }
        }

        @JavascriptInterface
        fun disconnectBluetooth(): Boolean {
            disconnectSocket()
            return true
        }
    }

    private fun disconnectSocket() {
        synchronized(socketLock) {
            try { bluetoothSocket?.close() } catch (_: Exception) { }
            bluetoothSocket = null
        }
    }

    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        disconnectSocket()
        if (::webView.isInitialized) {
            webView.removeJavascriptInterface("AndroidBridge")
            webView.destroy()
        }
        super.onDestroy()
    }
}
