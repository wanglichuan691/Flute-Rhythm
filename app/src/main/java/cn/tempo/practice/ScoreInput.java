package cn.tempo.practice;

import java.io.*;
import java.util.*;
import java.util.zip.*;
import android.util.Xml;
import org.xmlpull.v1.XmlPullParser;

final class ScoreInput {
    static final class InputError extends IOException {
        InputError(String why){super(why);}
    }
    static byte[] limited(InputStream in,int cap) throws IOException {
        if(in==null)throw new InputError("没有读取到文件");
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();byte[] buffer=new byte[8192];int n;
        while((n=in.read(buffer))!=-1){if(bytes.size()+n>cap)throw new InputError("谱文件较大，请分段导出后再试");bytes.write(buffer,0,n);}return bytes.toByteArray();
    }
    static byte[] readXml(InputStream stream)throws Exception {
        BufferedInputStream in=new BufferedInputStream(stream);in.mark(4);int a=in.read(),b=in.read();in.reset();
        if(a!='P'||b!='K')return limited(in,2*1024*1024);
        byte[] zipped=limited(in,6*1024*1024);String root=null;
        try(ZipInputStream zip=new ZipInputStream(new ByteArrayInputStream(zipped))){
            ZipEntry e;int count=0,total=0;while((e=zip.getNextEntry())!=null){if(++count>128)throw new InputError("压缩谱包含过多文件");
                byte[] data=limited(zip,2*1024*1024);total+=data.length;if(total>12*1024*1024)throw new InputError("压缩谱内容过大");
                if(e.getName().equals("META-INF/container.xml")){
                    XmlPullParser parser=Xml.newPullParser();parser.setInput(new ByteArrayInputStream(data),null);
                    while(parser.next()!=XmlPullParser.END_DOCUMENT){if(parser.getEventType()==XmlPullParser.START_TAG&&parser.getName().equals("rootfile")){root=parser.getAttributeValue(null,"full-path");break;}}
                }
            }
        }
        if(root==null)throw new InputError("MXL 缺少主谱文件索引");
        try(ZipInputStream zip=new ZipInputStream(new ByteArrayInputStream(zipped))){ZipEntry e;while((e=zip.getNextEntry())!=null){if(e.getName().equals(root))return limited(zip,2*1024*1024);}}
        throw new InputError("MXL 中没有找到指定的主谱文件");
    }
}
