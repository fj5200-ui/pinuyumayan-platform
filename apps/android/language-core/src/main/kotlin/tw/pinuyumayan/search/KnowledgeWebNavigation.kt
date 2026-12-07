package tw.pinuyumayan.search

import java.net.URI

/** The host opts in with an observed Web origin. No production canonical host is guessed. */
object KnowledgeWebNavigation {
    private val verifiedHosts = setOf("beta.pinuyumayan.tw")
    fun destination(target: SearchTarget, origin: URI): URI {
        require(target.kind == SearchKind.knowledge)
        require(origin.scheme == "https" && origin.host in verifiedHosts)
        require(origin.port == -1 || origin.port == 443)
        require(origin.rawUserInfo == null && origin.rawQuery == null && origin.rawFragment == null)
        require(origin.rawPath == "" || origin.rawPath == "/")
        return origin.resolve("/support/help/" + target.routeKey)
    }
}
