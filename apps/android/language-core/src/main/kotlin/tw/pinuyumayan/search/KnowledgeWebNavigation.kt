package tw.pinuyumayan.search

import java.net.URI

/** The host opts in with an observed Web origin. No production canonical host is guessed. */
object KnowledgeWebNavigation {
    fun destination(target: SearchTarget, origin: URI): URI {
        require(target.kind == SearchKind.knowledge)
        return verifyPublicWebOrigin(origin).resolve("/support/help/" + target.routeKey)
    }
}
