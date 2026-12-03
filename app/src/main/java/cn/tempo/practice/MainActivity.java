package cn.tempo.practice;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.ImageDecoder;
import android.graphics.pdf.PdfRenderer;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String HOME = "https://" + HOST + "/index.html";
    private static final int XML = 101, PAPER = 102;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ExecutorService feedbackWorker = Executors.newSingleThreadExecutor();
    private volatile boolean networkAllowed;
    private final Object feedbackLock = new Object();
    private FeedbackSender feedbackSender;
    private long lastFeedback = -60000;
    private volatile boolean foreground;
    private WebView web;
    private FrameLayout frame;
    private ImageView splash;
    private AudioManager audio;
    private android.os.Vibrator motor;
    private final AudioAttributes pulseAttributes = new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
    private AudioFocusRequest focus;
    private final Object focusLock = new Object();
    private boolean audioHeld;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        networkAllowed = getSharedPreferences("practice", MODE_PRIVATE).getBoolean("networkAllowed", true);
        motor = (android.os.Vibrator)getSystemService(Context.VIBRATOR_SERVICE);
        if (Build.VERSION.SDK_INT >= 33) registerSystemBack();
        audio = (AudioManager)getSystemService(Context.AUDIO_SERVICE);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setWillPauseWhenDucked(true).setOnAudioFocusChangeListener(change -> {if(change<0) stopPractice();}).build();
        web = new WebView(this);
        frame = new FrameLayout(this);
        frame.setBackgroundColor(0xfffaf8f1);
        if(Build.VERSION.SDK_INT>=35) frame.setOnApplyWindowInsetsListener((v,insets)->{
            android.graphics.Insets safe=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
            v.setPadding(safe.left,safe.top,safe.right,safe.bottom);return insets;
        });
        frame.addView(web);
        splash=new ImageView(this);
        splash.setImageResource(R.drawable.launch_cover);
        splash.setScaleType(ImageView.ScaleType.CENTER_CROP);
        splash.setBackgroundColor(0xfffaf8f1);
        frame.addView(splash,new FrameLayout.LayoutParams(-1,-1));
        setContentView(frame);
        WebSettings settings=web.getSettings();settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setBackgroundColor(0xfffaf8f1);web.addJavascriptInterface(new PracticeBridge(),"PracticeDevice");
        web.setWebViewClient(new WebViewClient(){
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest req){
                Uri u=req.getUrl();String path=u.getPath();
                if("https".equals(u.getScheme())&&HOST.equals(u.getAuthority())&&path!=null&&(path.matches("/audio/(bamboo|block|drum)-[01]\\.wav") || path.matches("/audio/(spring|evening)-[0-7]\\.wav") || path.matches("/scores/bili-[0-9]{3}-[0-9]{2}\\.jpg") || path.matches("/scores/dy-[0-9]{2}\\.jpg") || path.matches("/(feedback\\.js|flute-audio\\.js|notation\\.js|course-scores\\.js|course-sources\\.js|index\\.html|app\\.js|library\\.js|numbered-reader\\.js|profile-store\\.js|score-editor\\.js|app\\.css|icon\\.svg|launch_cover\\.jpg)"))){
                    String mime=path.endsWith(".wav")?"audio/wav":path.endsWith(".js")?"application/javascript":path.endsWith(".css")?"text/css":path.endsWith(".svg")?"image/svg+xml":path.endsWith(".jpg")?"image/jpeg":"text/html";
                    try{return new WebResourceResponse(mime,path.endsWith(".wav")?null:"UTF-8",getAssets().open(path.substring(1)));}catch(IOException ignored){}
                }
                return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",null,new ByteArrayInputStream(new byte[0]));
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest req){
                Uri u=req.getUrl();String host=u.getHost();
                if(req.isForMainFrame()&&"https".equals(u.getScheme())&&("www.bilibili.com".equals(host)||"www.douyin.com".equals(host))){
                    if(!networkAllowed){message("联网功能已关闭，请在设置中开启后查看在线课程。");return true;}
                    try {startActivity(new Intent(Intent.ACTION_VIEW,u));}catch(ActivityNotFoundException e){message("未找到可打开课程的浏览器");}
                }
                return true;
            }
            @Override public void onPageFinished(WebView view,String url){
                super.onPageFinished(view,url);
                if(splash!=null&&splash.getVisibility()==android.view.View.VISIBLE){
                    splash.animate().alpha(0f).setDuration(360).withEndAction(()->{splash.setVisibility(android.view.View.GONE);splash.setAlpha(1f);}).start();
                }
            }
        });
        web.loadUrl(HOME);
    }
    public final class PracticeBridge {
        @JavascriptInterface public boolean networkEnabled(){return networkAllowed;}
        @JavascriptInterface public void setNetworkEnabled(boolean enabled){
            networkAllowed=enabled;
            getSharedPreferences("practice",MODE_PRIVATE).edit().putBoolean("networkAllowed",enabled).apply();
            if(!enabled)synchronized(feedbackLock){if(feedbackSender!=null)feedbackSender.cancel();}
        }
        @JavascriptInterface public void sendFeedback(String id,String text){
            if(id==null||!id.matches("[A-Za-z0-9-]{8,80}"))return;
            if(!networkAllowed){feedbackResult(id,"disabled");return;}
            if(text==null||text.trim().isEmpty()||text.length()>2000){feedbackResult(id,"invalid");return;}
            android.net.ConnectivityManager manager=(android.net.ConnectivityManager)getSystemService(Context.CONNECTIVITY_SERVICE);
            android.net.Network network=manager.getActiveNetwork();
            android.net.NetworkCapabilities caps=network==null?null:manager.getNetworkCapabilities(network);
            if(caps==null||!caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)){
                feedbackResult(id,"offline");return;
            }
            final FeedbackSender sender;
            synchronized(feedbackLock){
                if(feedbackSender!=null){feedbackResult(id,"busy");return;}
                long now=android.os.SystemClock.elapsedRealtime();
                if(now-lastFeedback<60000){feedbackResult(id,"rate_limited");return;}
                sender=new FeedbackSender();feedbackSender=sender;
            }
            final String content=text.trim();final String version=version();
            feedbackWorker.execute(()->{
                String result=networkAllowed?sender.send(content,version,Build.VERSION.SDK_INT):"disabled";
                synchronized(feedbackLock){if("sent".equals(result))lastFeedback=android.os.SystemClock.elapsedRealtime();feedbackSender=null;}
                feedbackResult(id,result);
            });
        }
        @JavascriptInterface public boolean acquire(){
            synchronized(focusLock){if(!foreground)return false;
                if(!audioHeld) audioHeld=audio.requestAudioFocus(focus)==AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
                if(audioHeld)runOnUiThread(()->{if(foreground)getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);});
                return audioHeld;
            }
        }
        @JavascriptInterface public void release(){releaseAudio();}
        @JavascriptInterface public boolean hasMotor(){return motor != null && motor.hasVibrator();}
        @JavascriptInterface public void beatPulse(boolean strong){
            synchronized(focusLock){
                if(!foreground || !audioHeld || !hasMotor())return;
                int strength=motor.hasAmplitudeControl()?(strong?185:85):android.os.VibrationEffect.DEFAULT_AMPLITUDE;
                motor.vibrate(android.os.VibrationEffect.createOneShot(strong?38:20,strength),pulseAttributes);
            }
        }
        @JavascriptInterface public String version(){
            try{return getPackageManager().getPackageInfo(getPackageName(),0).versionName;}
            catch(android.content.pm.PackageManager.NameNotFoundException ex){return "—";}
        }
        @JavascriptInterface public void setChrome(String hex,boolean dark){
            if(hex==null || !hex.matches("#[0-9a-fA-F]{6}"))return;
            final int color=Color.parseColor(hex);
            runOnUiThread(()->{
                if(isDestroyed())return;
                frame.setBackgroundColor(color);getWindow().setStatusBarColor(color);getWindow().setNavigationBarColor(color);
                android.view.View decor=getWindow().getDecorView();
                int icons=android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                int flags=decor.getSystemUiVisibility();decor.setSystemUiVisibility(dark?(flags & ~icons):(flags | icons));
            });
        }
        @JavascriptInterface public int previousTempo(){return getSharedPreferences("practice",MODE_PRIVATE).getInt("tempo",72);}
        @JavascriptInterface public int previousMeter(){return getSharedPreferences("practice",MODE_PRIVATE).getInt("meter",4);}
        @JavascriptInterface public void pick(String kind){runOnUiThread(()->{
            Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            if("paper".equals(kind))i.putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"image/*","application/pdf"});
            try{startActivityForResult(i,"paper".equals(kind)?PAPER:XML);}catch(ActivityNotFoundException e){message("没有可用的文件选择器");}
        });}
    }
    private void feedbackResult(String id,String status){runOnUiThread(()->{
        if(web!=null&&!isDestroyed())web.evaluateJavascript("window.receiveFeedback && window.receiveFeedback("+JSONObject.quote(id)+","+JSONObject.quote(status)+")",null);
    });}
    private void releaseAudio(){synchronized(focusLock){if(motor!=null)motor.cancel();if(audioHeld){audio.abandonAudioFocusRequest(focus);audioHeld=false;}}
        runOnUiThread(()->getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON));}
    private void stopPractice(){runOnUiThread(()->{if(web!=null)web.evaluateJavascript("window.stopPractice && window.stopPractice()",null);releaseAudio();});}
    private void message(String s){Toast.makeText(this,s,Toast.LENGTH_LONG).show();}
    private String displayName(Uri u){try(Cursor c=getContentResolver().query(u,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)){
        if(c!=null&&c.moveToFirst()&&c.getString(0)!=null)return c.getString(0);
    }catch(RuntimeException ignored){}return "我的乐谱";}
    private void send(String kind,String name,String value){runOnUiThread(()->{if(web!=null)web.evaluateJavascript("window.receiveScore("+JSONObject.quote(kind)+","+JSONObject.quote(name)+","+JSONObject.quote(value)+")",null);});}
    private interface Job{void run() throws Exception;}
    private void importJob(Job job){worker.execute(()->{try{job.run();}catch(Exception e){send("error","",e instanceof ScoreInput.InputError?e.getMessage():"无法读取这份文件，请检查格式或重新选择。");}});}
    @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);
        if(result!=RESULT_OK||data==null||data.getData()==null||(request!=XML&&request!=PAPER))return;
        Uri uri=data.getData();if(!"content".equals(uri.getScheme()))return;
        importJob(()->{String name=displayName(uri);String mime=getContentResolver().getType(uri);
            if(request==XML){try(InputStream in=getContentResolver().openInputStream(uri)){
                send("xml",name,Base64.encodeToString(ScoreInput.readXml(in),Base64.NO_WRAP));}return;}
            if("application/pdf".equals(mime)||name.toLowerCase(java.util.Locale.ROOT).endsWith(".pdf")){
                int count;try(ParcelFileDescriptor fd=getContentResolver().openFileDescriptor(uri,"r");PdfRenderer pdf=new PdfRenderer(fd)){count=pdf.getPageCount();}
                if(count==1)renderPage(uri,name,0);else if(count>1)runOnUiThread(()->askPage(uri,name,count));return;
            }
            Bitmap bmp=ImageDecoder.decodeBitmap(ImageDecoder.createSource(getContentResolver(),uri),(decoder,info,src)->{
                int w=info.getSize().getWidth(),h=info.getSize().getHeight();double scale=Math.min(1,1800.0/Math.max(w,h));
                decoder.setTargetSize(Math.max(1,(int)(w*scale)),Math.max(1,(int)(h*scale)));decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
            });sendPaper(name,bmp);
        });
    }
    private void askPage(Uri uri,String name,int total){if(isFinishing()||isDestroyed())return;
        EditText input=new EditText(this);input.setInputType(android.text.InputType.TYPE_CLASS_NUMBER);input.setText("1");input.selectAll();
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("选择练习页（共 "+total+" 页）").setView(input).setNegativeButton("取消",null).setPositiveButton("导入",null).create();
        dialog.setOnShowListener(d->dialog.getButton(-1).setOnClickListener(v->{int n;try{n=Integer.parseInt(input.getText().toString());}catch(NumberFormatException ex){n=0;}
            if(n<1||n>total){input.setError("请输入 1 到 "+total);return;}final int page=n-1;dialog.dismiss();importJob(()->renderPage(uri,name,page));}));dialog.show();
    }
    private void renderPage(Uri u,String name,int n)throws IOException{
        try(ParcelFileDescriptor fd=getContentResolver().openFileDescriptor(u,"r");PdfRenderer pdf=new PdfRenderer(fd);PdfRenderer.Page page=pdf.openPage(n)){
            double scale=1800.0/Math.max(page.getWidth(),page.getHeight());Bitmap bmp=Bitmap.createBitmap(Math.max(1,(int)(page.getWidth()*scale)),Math.max(1,(int)(page.getHeight()*scale)),Bitmap.Config.ARGB_8888);
            bmp.eraseColor(Color.WHITE);page.render(bmp,null,null,PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);sendPaper(name+" · 第 "+(n+1)+" 页",bmp);
        }
    }
    private void sendPaper(String name,Bitmap bmp){try{ByteArrayOutputStream bytes=new ByteArrayOutputStream();bmp.compress(Bitmap.CompressFormat.JPEG,88,bytes);send("paper",name,Base64.encodeToString(bytes.toByteArray(),Base64.NO_WRAP));}finally{bmp.recycle();}}
    @Override protected void onResume(){super.onResume();foreground=true;if(web!=null)web.onResume();}
    @Override protected void onPause(){foreground=false;stopPractice();if(web!=null)web.onPause();super.onPause();}
    @android.annotation.TargetApi(33)
    private void registerSystemBack(){getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
        android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::handleSystemBack);}
    @Override public void onBackPressed(){handleSystemBack();}
    private void handleSystemBack(){if(web==null){finish();return;}web.evaluateJavascript("window.practiceBack ? window.practiceBack() : false",v->{if(!"true".equals(v))finish();});}
    @Override protected void onDestroy(){synchronized(feedbackLock){if(feedbackSender!=null)feedbackSender.cancel();}feedbackWorker.shutdownNow();worker.shutdownNow();releaseAudio();if(web!=null){web.removeJavascriptInterface("PracticeDevice");((android.view.ViewGroup)web.getParent()).removeView(web);web.destroy();web=null;}super.onDestroy();}
}
