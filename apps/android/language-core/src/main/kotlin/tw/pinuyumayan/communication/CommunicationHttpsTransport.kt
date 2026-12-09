package tw.pinuyumayan.communication

import tw.pinuyumayan.identity.HttpTransport
import tw.pinuyumayan.identity.TransportResponse
import tw.pinuyumayan.network.PublicApiOrigins
import java.net.HttpURLConnection
import java.net.URI
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction

/** Bounded, no-cache HTTPS transport. Redirects never carry a member token to another origin. */
class CommunicationHttpsTransport: HttpTransport {
    override fun execute(method: String,url: String,body: String?,headers: Map<String,String>): TransportResponse {
        val uri=URI(url)
        PublicApiOrigins.release(URI(uri.scheme,null,uri.host,uri.port,"",null,null))
        require(uri.rawUserInfo==null && uri.rawFragment==null && uri.rawPath==CommunicationContract.PATH)
        require(method=="GET" || method=="POST")
        val conn=uri.toURL().openConnection() as HttpURLConnection
        try {
            conn.requestMethod=method;conn.connectTimeout=10_000;conn.readTimeout=20_000
            conn.instanceFollowRedirects=false;conn.useCaches=false
            headers.forEach { (key,value)->conn.setRequestProperty(key,value) }
            if(body!=null){
                val bytes=body.toByteArray(Charsets.UTF_8)
                require(bytes.size<=16_384 && method=="POST")
                conn.doOutput=true;conn.setFixedLengthStreamingMode(bytes.size)
                conn.outputStream.use { it.write(bytes) }
            }
            val status=conn.responseCode
            val limit=if(status==200)512_000 else 16_384
            if(conn.contentLengthLong>limit)throw IOException("oversize communication response")
            if(status==200 && conn.contentType?.substringBefore(';')?.trim()?.lowercase()!="application/json")
                throw IOException("invalid communication response type")
            val stream=if(status in 200..299)conn.inputStream else conn.errorStream
            val output=ByteArrayOutputStream()
            stream?.use { input ->
                val bytes=ByteArray(8192)
                while(true){
                    val count=input.read(bytes);if(count<0)break
                    if(output.size()+count>limit)throw IOException("oversize communication response")
                    output.write(bytes,0,count)
                }
            }
            val text=Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(output.toByteArray())).toString()
            return TransportResponse(status,text)
        } finally { conn.disconnect() }
    }
}
