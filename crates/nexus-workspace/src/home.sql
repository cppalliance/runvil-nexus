WITH recent AS (
    SELECT CASE WHEN edition IS NOT NULL THEN -edition WHEN sender=$1 THEN recipient ELSE sender END AS thread,
           id, sender, sent FROM messages m
    WHERE recipient=$1 OR (sender=$1 AND recipient IS NOT NULL)
       OR edition IN (SELECT edition FROM edition_access WHERE member=$1)
), summaries AS (
    SELECT r.thread, max(r.sent) AS sent, max(r.id) AS latest,
           count(*) FILTER (WHERE r.sender<>$1 AND r.id>coalesce(s.seen,0)) AS unread,
           coalesce(bool_or(s.muted),false) AS muted
    FROM recent r LEFT JOIN thread_state s ON s.member=$1 AND s.thread=r.thread
    WHERE r.thread IS NOT NULL GROUP BY r.thread
)
SELECT json_build_object(
    'people', ARRAY(SELECT json_build_object('id',id,'name',name,'avatar',photo,'online',id=ANY($2::int[]))
                    FROM profiles WHERE status='active' ORDER BY name,id),
    'files', ARRAY(SELECT json_build_object('id',id,'name',name,'modified',modified,
                    'versions',(SELECT count(*) FROM editions WHERE document=d.id))
                    FROM documents d WHERE owner=$1 ORDER BY modified DESC),
    'shares', ARRAY(SELECT json_build_object('id',e.id,'name',e.name,'owner',d.owner,'version',e.version,
                    'note',e.note,'shared',r.shared,'document',d.id)
                    FROM readers r JOIN editions e ON r.edition=e.id JOIN documents d ON d.id=e.document
                    JOIN users u ON u.id=d.owner WHERE r.member=$1 AND u.status='active' ORDER BY r.shared DESC),
    'threads', ARRAY(SELECT json_build_object('key',s.thread,'unread',s.unread,'latest',s.latest,'muted',s.muted,
                    'name',coalesce(e.name || ' · v' || e.version,u.name),'sent',s.sent)
                    FROM summaries s LEFT JOIN editions e ON e.id=-s.thread
                    LEFT JOIN users u ON u.id=s.thread AND u.status='active'
                    WHERE e.id IS NOT NULL OR u.id IS NOT NULL ORDER BY s.latest DESC)
)
