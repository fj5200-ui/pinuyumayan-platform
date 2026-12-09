package tw.pinuyumayan.validation.communication
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.lifecycle.lifecycleScope
import androidx.compose.runtime.mutableStateOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URI
import org.json.JSONObject
import tw.pinuyumayan.identity.HttpTransport
import tw.pinuyumayan.identity.TransportResponse
import tw.pinuyumayan.communication.CommunicationApiClient
import tw.pinuyumayan.communication.MemberCommunicationHost
import tw.pinuyumayan.communication.CommunicationContract
import tw.pinuyumayan.communication.AndroidCommunicationOutbox
import tw.pinuyumayan.pds.PdsTheme
import androidx.compose.material3.Text

/** Only this validation APK has a loopback transport; product origin validation remains unchanged. */
class LocalValidationTransport: HttpTransport {
 override fun execute(method:String,url:String,body:String?,headers:Map<String,String>):TransportResponse {
  val uri=URI(url)
  require(uri.host=="beta-api.pinuyumayan.tw" && uri.rawPath==CommunicationContract.PATH)
  val local="http://127.0.0.1:19717"+uri.rawPath+(uri.rawQuery?.let{"?"+it}?:"")
  val conn=URI(local).toURL().openConnection() as HttpURLConnection
  try {
   conn.requestMethod=method;conn.connectTimeout=5000;conn.readTimeout=20000;conn.instanceFollowRedirects=false
   headers.forEach { (k,v)->conn.setRequestProperty(k,v) }
   if(body!=null){conn.doOutput=true;conn.setFixedLengthStreamingMode(body.toByteArray().size);conn.outputStream.use{it.write(body.toByteArray())}}
   val status=conn.responseCode
   val stream=if(status in 200..299)conn.inputStream else conn.errorStream
   return TransportResponse(status,stream?.bufferedReader()?.use{it.readText()})
  } finally {conn.disconnect()}
 }
}
class CommunicationProofActivity:ComponentActivity(){
 companion object { @Volatile var latest:CommunicationProofActivity?=null }
 @Volatile var fixture:JSONObject?=null
 val dark=mutableStateOf(false)
 val client=CommunicationApiClient("https://beta-api.pinuyumayan.tw",LocalValidationTransport())
 override fun onCreate(savedInstanceState:Bundle?){
  super.onCreate(savedInstanceState)
  latest=this
  setContent{PdsTheme{Text("正在連接隔離驗證服務")}}
  lifecycleScope.launch {
   val f=withContext(Dispatchers.IO){JSONObject(URI("http://127.0.0.1:19717/fixture").toURL().readText())}
   fixture=f
   val actor=f.getJSONArray("accounts").getJSONObject(0)
   val outbox=AndroidCommunicationOutbox.open(this@CommunicationProofActivity,"https://beta-api.pinuyumayan.tw",actor.getString("id"))
   setContent{PdsTheme(dark=dark.value,motionEnabled=false){
    MemberCommunicationHost(actor.getString("token"),actor.getString("session"),client,outbox,onBack={finish()},onSignInRequired={})
   }}
  }
 }
}
