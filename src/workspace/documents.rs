use super::*;
use axum::extract::{Path, Query};
use serde::Deserialize;

#[derive(Deserialize)]
pub(super) struct History {
    before: Option<i32>,
}
pub(super) async fn open(mut w: Workspace, Path(id): Path<i32>, Query(q): Query<History>) -> Reply {
    let file=sqlx::query_scalar::<_,Value>("SELECT json_build_object('name',name,'body',body,'generation',generation,
    'history',ARRAY(SELECT json_build_object('id',e.id,'version',version,'name',e.name,'note',note,'created',created,
    'readers',ARRAY(SELECT member FROM readers WHERE edition=e.id ORDER BY member))
    FROM editions e WHERE document=$1 AND version<$3 ORDER BY version DESC LIMIT 30))
    FROM documents WHERE id=$1 AND owner=$2")
    .bind(id).bind(w.me).bind(q.before.unwrap_or(i32::MAX)).fetch_optional(&mut *w.tx).await?.ok_or(MISSING)?;
    Ok(Json(file))
}

pub(super) async fn read(mut w: Workspace, Path(id): Path<i32>) -> Reply {
    let data=sqlx::query_scalar::<_,Value>("SELECT json_build_object('name',e.name,'body',e.body,'version',version,
    'owner',d.owner,'document',document,'note',note) FROM editions e JOIN documents d ON document=d.id
    JOIN edition_access a ON a.edition=e.id WHERE e.id=$1 AND a.member=$2")
    .bind(id).bind(w.me).fetch_optional(&mut *w.tx).await?.ok_or(MISSING)?;
    Ok(Json(data))
}

#[derive(Deserialize)]
pub(super) struct Draft {
    id: Option<i32>,
    generation: Option<i32>,
    name: String,
    body: String,
}
const STALE: Error = Error::new(
    StatusCode::CONFLICT,
    "A newer draft exists. Compare or save a copy.",
);
fn validate(name: &str, body: &str) -> Result<()> {
    let lower = name.to_ascii_lowercase();
    if name.len() > 200
        || name.trim() != name
        || name.contains(['/', '\\'])
        || name.contains(char::is_control)
        || !(lower.ends_with(".md") || lower.ends_with(".markdown"))
    {
        return Err(Error::bad("Choose a Markdown filename up to 200 bytes."));
    }
    if body.len() > 1_048_576 || body.contains('\0') {
        return Err(Error::bad(
            "Use UTF-8 Markdown up to 1 MiB without binary data.",
        ));
    }
    Ok(())
}

impl Workspace {
    async fn capacity(&mut self, bytes: usize) -> Result<()> {
        let used:i64=sqlx::query_scalar("SELECT coalesce((SELECT sum(octet_length(body)+1024) FROM documents WHERE owner=$1),0)
        + coalesce((SELECT sum(octet_length(e.body)+1024) FROM editions e JOIN documents d ON e.document=d.id WHERE owner=$1),0)")
        .bind(self.me).fetch_one(&mut *self.tx).await?;
        if used + bytes as i64 + 1024 > 128 * 1024 * 1024 {
            return Err(Error::bad("Workspace storage limit reached (128 MiB)."));
        }
        Ok(())
    }
    // Snapshot only the acknowledged generation. Repeating an unchanged save reuses its edition.
    async fn snapshot(&mut self, id: i32, generation: i32, note: &str) -> Result<i32> {
        if note.len() > 500 {
            return Err(Error::bad("Shorten the snapshot note."));
        }
        let (version,same,size):(i32,Option<i32>,i32)=sqlx::query_as(
            "SELECT coalesce(e.version,0),CASE WHEN e.name=d.name AND e.body=d.body THEN e.id END,octet_length(d.body)
             FROM documents d LEFT JOIN editions e ON e.document=d.id
             WHERE d.id=$1 AND owner=$2 AND generation=$3 ORDER BY version DESC LIMIT 1")
        .bind(id).bind(self.me).bind(generation).fetch_optional(&mut *self.tx).await?.ok_or(STALE)?;
        if let Some(existing) = same {
            return Ok(existing);
        }
        self.capacity(size as usize).await?;
        Ok(sqlx::query_scalar(
            "INSERT INTO editions(document,version,name,body,note)
            SELECT id,$2,name,body,$3 FROM documents WHERE id=$1 RETURNING id",
        )
        .bind(id)
        .bind(version + 1)
        .bind(note)
        .fetch_one(&mut *self.tx)
        .await?)
    }
}
pub(super) async fn save(Write(mut w, d): Write<Draft>) -> Reply {
    validate(&d.name, &d.body)?;
    let duplicate:bool=sqlx::query_scalar("SELECT EXISTS(SELECT FROM documents WHERE owner=$1 AND name=$2 AND id IS DISTINCT FROM $3)")
        .bind(w.me).bind(&d.name).bind(d.id).fetch_one(&mut *w.tx).await?;
    if duplicate {
        return Err(Error::bad(
            "That filename already exists. Choose another name.",
        ));
    }
    let (id, generation): (i32, i32) = if let Some(id) = d.id {
        let (generation,size,same):(i32,i32,bool)=sqlx::query_as("SELECT generation,octet_length(body),body=$3 AND name=$4 FROM documents WHERE id=$1 AND owner=$2")
        .bind(id).bind(w.me).bind(&d.body).bind(&d.name).fetch_optional(&mut *w.tx).await?.ok_or(MISSING)?;
        if same {
            return Ok(Json(json!({"id":id,"generation":generation})));
        }
        if Some(generation) != d.generation {
            return Err(STALE);
        }
        if d.body.len() > size as usize {
            w.capacity(d.body.len() - size as usize).await?
        }
        sqlx::query_as("UPDATE documents SET body=$2,name=$3,generation=generation+1,modified=now() WHERE id=$1 RETURNING id,generation")
        .bind(id).bind(d.body).bind(d.name).fetch_one(&mut *w.tx).await?
    } else {
        w.capacity(d.body.len()).await?;
        let id = sqlx::query_scalar(
            "INSERT INTO documents(owner,name,body) VALUES ($1,$2,$3) RETURNING id",
        )
        .bind(w.me)
        .bind(d.name)
        .bind(d.body)
        .fetch_one(&mut *w.tx)
        .await?;
        w.snapshot(id, 1, "Imported").await?;
        (id, 1)
    };
    let me = w.me;
    w.finish(&[me], json!({"id":id,"generation":generation}))
        .await
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
pub(super) enum Publication {
    Snapshot {
        id: i32,
        generation: i32,
        note: String,
        readers: Vec<i32>,
    },
    Restore {
        id: i32,
        generation: i32,
        edition: i32,
    },
    Revoke {
        id: i32,
        member: i32,
    },
}
pub(super) async fn publish(Write(mut w, action): Write<Publication>) -> Reply {
    let mut notify = vec![w.me];
    let result = match action {
        Publication::Snapshot {
            id,
            generation,
            note,
            readers,
        } => {
            let eid = w.snapshot(id, generation, &note).await?;
            let added: Vec<i32> = sqlx::query_scalar(
                "INSERT INTO readers(edition,member)
              SELECT $1,id FROM users WHERE id=ANY($2) AND id<>$3 AND status='active'
              ON CONFLICT DO NOTHING RETURNING member",
            )
            .bind(eid)
            .bind(&readers)
            .bind(w.me)
            .fetch_all(&mut *w.tx)
            .await?;
            let audience = w.audience(eid).await?;
            if readers.iter().any(|m| *m == w.me || !audience.contains(m)) {
                return Err(Error::bad("Choose active teammates."));
            }
            notify.extend(added);
            eid
        }
        Publication::Restore {
            id,
            generation,
            edition,
        } => {
            w.snapshot(id, generation, "Before restore").await?;
            sqlx::query(
                "UPDATE documents d SET body=e.body,generation=generation+1,modified=now()
            FROM editions e WHERE d.id=$1 AND e.document=d.id AND e.id=$2 RETURNING d.id",
            )
            .bind(id)
            .bind(edition)
            .fetch_optional(&mut *w.tx)
            .await?
            .ok_or(MISSING)?;
            edition
        }
        Publication::Revoke { id, member } => {
            sqlx::query(
                "DELETE FROM readers r USING editions e,documents d WHERE r.edition=e.id
             AND e.document=d.id AND d.id=$1 AND d.owner=$2 AND r.member=$3",
            )
            .bind(id)
            .bind(w.me)
            .bind(member)
            .execute(&mut *w.tx)
            .await?;
            notify.push(member);
            0
        }
    };
    w.finish(&notify, json!({"edition":result})).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn import_limits() {
        assert!(validate("Draft.MD", "λ").is_ok());
        for name in ["../draft.md", "a\\b.md", "draft.pdf", "a.md\n"] {
            assert!(validate(name, "").is_err());
        }
        assert!(validate("a.md", "\0").is_err());
        assert!(validate("a.md", &"x".repeat(1_048_577)).is_err());
    }
}
