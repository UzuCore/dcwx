#!/usr/bin/env python3
"""Private editor image preparation from an approved content review. No network."""
import argparse
import collections
import hashlib
import importlib.util
import json
import os
import pathlib
import re
import shutil
import sqlite3
import sys
import time

spec = importlib.util.spec_from_file_location("g5_package", pathlib.Path(__file__).with_name("gnuboard5-package.py"))
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)
MAX_BYTES = 512 * 1024**2
MAX_IMAGE = 20_000_000
MAX_REFS = 2000


def snapshot_hash(snapshot):
    path = p.canonical_local(snapshot)
    with p.directory(path.parent, private=True):
        with p.opened_file(path, private=True) as (f, st):
            p.require(0 < st.st_size <= p.MAX_SNAPSHOT, "snapshot_size")
            p.require(not any(os.path.lexists(str(path)+x) for x in ("-wal","-shm","-journal")), "snapshot_not_static")
            return p.hash_stream(f, st.st_size)


def extract(snapshot, source, origin, offset):
    path = p.canonical_local(snapshot)
    digest = snapshot_hash(path)
    p.require(re.fullmatch(r"[a-z][a-z0-9-]{1,29}", source) and -840 <= offset <= 840
              and re.fullmatch(r"https?://[A-Za-z0-9.-]+(?::[0-9]+)?", origin), "review_identity")
    db = sqlite3.connect(path.as_uri()+"?mode=ro&immutable=1", uri=True)
    try:
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA trusted_schema=OFF")
        p.require(db.execute("PRAGMA integrity_check").fetchall()==[("ok",)]
                  and not db.execute("PRAGMA foreign_key_check").fetchall(), "snapshot_integrity")
        info = {k:p.strict_json(v) for k,v in db.execute("SELECT key,value FROM review_info LIMIT 101")}
        p.require(info.get("format")=="dcwx-source-review-v1"
                  and info.get("target_status")=="not_cloudboard_not_public", "review_format")
        result = {
            "format":"cloudboard-gnuboard5-content-review-input-v1","source":source,
            "snapshot_sha256":digest,"timezone_offset_minutes":offset,"origins":[origin],
            "boards":[{"source_id":b,"target_slug":s,"target_name":n,"row":p.strict_json(r)}
                      for b,s,n,r in db.execute("SELECT * FROM source_boards ORDER BY source_id LIMIT 21")],
            "groups":[p.strict_json(r[0]) for r in db.execute("SELECT source_data FROM source_groups LIMIT 101")],
            "writes":[{"source_board":b,"row":p.strict_json(r)} for b,r in db.execute(
                "SELECT source_board,source_data FROM source_writes ORDER BY source_board,source_id LIMIT 20001")],
            "attachments":[{"source_board":b,"source_id":w,"slot":s,"status":st,"sha256":h,"bytes":n}
                for b,w,s,st,h,n in db.execute("SELECT source_board,source_post_id,slot,status,sha256,actual_bytes FROM source_attachments ORDER BY source_board,source_post_id,slot LIMIT 20001")],
            "member_ids":[r[0] for r in db.execute("SELECT source_id FROM source_members ORDER BY source_no LIMIT 5001")]
        }
    finally:
        db.close()
    p.require(snapshot_hash(path)==digest,"snapshot_changed")
    data = p.encoded(result)
    p.require(len(data)<=32*1024**2,"review_input_size")
    return data


def image_type(head):
    if head.startswith(b"\xff\xd8\xff"): return "jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"): return "png"
    if head.startswith((b"GIF87a",b"GIF89a")): return "gif"
    if head[:4]==b"RIFF" and head[8:12]==b"WEBP": return "webp"
    if head.startswith(b"BM"): return "bmp"
    return None


def path_parts(value):
    p.require(isinstance(value,str) and value.count("/")==1,"image_path")
    folder,name=value.split("/")
    p.require(re.fullmatch(r"[A-Za-z0-9_-]{1,60}",folder) and p.safe_segment(name),"image_path")
    return folder,name


def copy_image(root_fd, objects, path, remaining):
    folder,name=path_parts(path)
    temporary=".image-copy.part"
    created=False
    try:
        with p.directory(folder,parent_fd=root_fd) as folder_fd:
            with p.opened_file(name,dir_fd=folder_fd) as (src,st):
                if not 0<st.st_size<=MAX_IMAGE:
                    return {"status":"size_limit","bytes":st.st_size}
                if st.st_size>remaining:
                    return {"status":"budget_limit","bytes":st.st_size}
                kind=image_type(src.read(16))
                if not kind:
                    return {"status":"unsupported_signature","bytes":st.st_size}
                src.seek(0)
                fd=os.open(temporary,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=objects)
                created=True
                with os.fdopen(fd,"wb") as dest:
                    digest=p.hash_stream(src,st.st_size,dest)
                    dest.flush()
                    os.fsync(dest.fileno())
                p.check_blob(objects,temporary,digest,st.st_size)
        blob=digest+".blob"
        if p.exists_at(objects,blob):
            p.check_blob(objects,blob,digest,st.st_size)
        else:
            os.link(temporary,blob,src_dir_fd=objects,dst_dir_fd=objects,follow_symlinks=False)
        return {"status":"copied_hash_verified","bytes":st.st_size,"sha256":digest,"signature":kind,
                "blob":"objects/"+blob}
    except FileNotFoundError:
        if created:
            raise
        return {"status":"missing"}
    except (p.ArchiveError,OSError) as exc:
        if created:
            # A write or verification failure must not be mistaken for a missing image.
            raise
        return {"status":"unsafe_or_unreadable"}
    finally:
        if created:
            os.unlink(temporary,dir_fd=objects)
            os.fsync(objects)


def load_review(snapshot, review, reviewed_sha):
    digest=snapshot_hash(snapshot)
    review=p.canonical_local(review)
    with p.directory(review.parent,private=True):
        with p.opened_file(review,private=True) as (f,st):
            p.require(0<st.st_size<=32*1024**2,"review_size")
            data=f.read()
    p.require(hashlib.sha256(data).hexdigest()==reviewed_sha,"review_hash_mismatch")
    raw=p.strict_json(data)
    p.require(raw["format"]=="cloudboard-gnuboard5-private-content-review-v1"
              and raw["snapshot_sha256"]==digest and raw["policy"]["public"] is False
              and raw["policy"]["preview_is_not_publishable"] is True,"review_identity")
    posts={r["source_id"] for r in raw["posts"]}
    refs=raw["images"]
    p.require(isinstance(refs,list) and len(refs)<=MAX_REFS,"image_count_limit")
    paths=collections.Counter()
    seen=set()
    unresolved=0
    for ref in refs:
        key=(ref["source_post_id"],ref["ordinal"])
        p.require(key[0] in posts and p.integer(key[1],1,MAX_REFS) and key not in seen
                  and ref["target_attachment_id"] is None and p.SHA.fullmatch(ref["source_url_sha256"]),
                  "image_reference")
        seen.add(key)
        if ref["kind"]=="local_editor":
            path_parts(ref["path"])
            paths[ref["path"]]+=1
        else:
            p.require(ref["kind"]=="unresolved_image" and ref["path"] is None,"image_reference")
            unresolved+=1
    p.require(raw["report"]["local_image_references"]==sum(paths.values())
              and raw["report"]["unresolved_image_references"]==unresolved
              and raw["report"]["unique_local_images"]==len(paths),"image_count_mismatch")
    return digest,paths,unresolved


def summarize(paths, unresolved, results, objects):
    counts=dict(collections.Counter(r["status"] for r in results))
    return {"local_references":sum(paths.values()),"unique_paths":len(paths),
            "unresolved_external_or_other_references":unresolved,"status_counts":counts,
            "verified_bytes":sum(r["bytes"] for r in results if r["status"]=="copied_hash_verified"),
            "unique_objects":len(objects),"unique_bytes":sum(objects.values()),
            "all_local_sources_present":counts.get("copied_hash_verified",0)==len(paths),
            "remote_uploaded":False}


def pack(snapshot, review, reviewed_sha, files_root, output):
    digest,paths,unresolved=load_review(snapshot,review,reviewed_sha)
    root=p.canonical_local(files_root)
    out=pathlib.Path(output)
    parent=p.canonical_local(out.parent)
    p.require(out.is_absolute() and p.safe_segment(out.name)
              and parent!=root and root not in parent.parents,"output_path")
    p.require(shutil.disk_usage(parent).free>=MAX_BYTES+64*1024**2,"insufficient_free_space")
    start=time.monotonic()
    created=False
    try:
        with p.directory(parent,private=True) as parent_fd:
            os.mkdir(out.name,0o700,dir_fd=parent_fd)
            created=True
            os.fsync(parent_fd)
            with p.directory(out,private=True) as fd, p.directory(root) as src:
                os.mkdir("objects",0o700,dir_fd=fd)
                results=[]
                verified=0
                objects={}
                with p.directory("objects",private=True,parent_fd=fd) as dst:
                    for path,n in sorted(paths.items()):
                        record=copy_image(src,dst,path,MAX_BYTES-verified)
                        if record["status"]=="copied_hash_verified":
                            verified+=record["bytes"]
                            objects[record["sha256"]]=record["bytes"]
                        results.append({"path":path,"references":n,**record})
                    p.require(set(os.listdir(dst))=={sha+".blob" for sha in objects},"object_set")
                    for sha,size in objects.items():
                        p.check_blob(dst,sha+".blob",sha,size)
                summary=summarize(paths,unresolved,results,objects)
                manifest={"format":"cloudboard-private-editor-image-package-v1","review_sha256":reviewed_sha,
                          "snapshot_sha256":digest,"public":False,"summary":summary,"files":results,
                          "note":"File signature and SHA-256 only; not a decode, malware scan or publication approval."}
                m=p.encoded(manifest)
                p.put_new(fd,"manifest.json",m)
                p.put_new(fd,"complete.json",p.encoded({"manifest_sha256":hashlib.sha256(m).hexdigest(),
                                                       "local_package_verified":True,"all_local_sources_present":summary["all_local_sources_present"]}))
        return {**summary,"output":str(out),"elapsed_seconds":round(time.monotonic()-start,3)}
    except BaseException:
        if created:
            shutil.rmtree(out)
        raise


def verify(snapshot, review, reviewed_sha, output):
    digest,paths,unresolved=load_review(snapshot,review,reviewed_sha)
    with p.directory(p.canonical_local(output),private=True) as fd:
        p.require(set(os.listdir(fd))=={"manifest.json","complete.json","objects"},"package_entries")
        data=p.private_bytes(fd,"manifest.json",p.MAX_MANIFEST)
        raw=p.strict_json(data)
        p.require(raw["format"]=="cloudboard-private-editor-image-package-v1"
                  and raw["snapshot_sha256"]==digest and raw["review_sha256"]==reviewed_sha
                  and raw["public"] is False,"review_identity")
        results=raw["files"]
        p.require(isinstance(results,list) and len(results)==len(paths),"image_count_mismatch")
        seen=set()
        objects={}
        for f in results:
            path_parts(f["path"])
            p.require(f["path"] not in seen and f["path"] in paths
                      and f["references"]==paths[f["path"]],"image_reference")
            seen.add(f["path"])
            if f["status"]=="copied_hash_verified":
                sha=f["sha256"];size=f["bytes"]
                p.require(p.SHA.fullmatch(sha) and p.integer(size,1,MAX_IMAGE)
                          and f["blob"]=="objects/"+sha+".blob"
                          and f["signature"] in ("jpeg","png","gif","webp","bmp"),"image_object")
                p.require(objects.setdefault(sha,size)==size,"image_object")
            else:
                p.require(f["status"] in ("missing","unsafe_or_unreadable","size_limit","budget_limit","unsupported_signature")
                          and "blob" not in f and "sha256" not in f,"image_status")
        summary=summarize(paths,unresolved,results,objects)
        p.require(summary==raw["summary"] and summary["verified_bytes"]<=MAX_BYTES,"image_package_totals")
        complete=p.strict_json(p.private_bytes(fd,"complete.json",4096))
        p.require(complete=={"manifest_sha256":hashlib.sha256(data).hexdigest(),"local_package_verified":True,
                             "all_local_sources_present":summary["all_local_sources_present"]},"package_completion")
        with p.directory("objects",private=True,parent_fd=fd) as obj:
            p.require(set(os.listdir(obj))=={s+".blob" for s in objects},"object_set")
            for sha,size in objects.items():
                p.check_blob(obj,sha+".blob",sha,size)
        return {**summary,"status":"verified"}


def main():
    os.umask(0o077)
    args=argparse.ArgumentParser(description=__doc__)
    sub=args.add_subparsers(dest="command",required=True)
    e=sub.add_parser("extract")
    e.add_argument("--snapshot",required=True)
    e.add_argument("--source",required=True)
    e.add_argument("--origin",required=True)
    e.add_argument("--offset",type=int,required=True)
    e.add_argument("--output",required=True)
    s=sub.add_parser("pack")
    for name in ("snapshot","review","review-sha","files-root","output"):
        s.add_argument("--"+name,required=True)
    s.add_argument("--confirm",choices=["private-editor-archive"],required=True)
    v=sub.add_parser("verify")
    for name in ("snapshot","review","review-sha","output"):
        v.add_argument("--"+name,required=True)
    a=args.parse_args()
    if a.command=="extract":
        data=extract(a.snapshot,a.source,a.origin,a.offset)
        out=pathlib.Path(a.output)
        p.require(out.is_absolute() and p.safe_segment(out.name),"output_path")
        with p.directory(p.canonical_local(out.parent),private=True) as fd:
            p.put_new(fd,out.name,data)
        print(json.dumps({"status":"private_input_created","bytes":len(data)}))
    elif a.command=="pack":
        print(json.dumps(pack(a.snapshot,a.review,a.review_sha,a.files_root,a.output),ensure_ascii=True))
    else:
        print(json.dumps(verify(a.snapshot,a.review,a.review_sha,a.output),ensure_ascii=True))


if __name__=="__main__":
    try:
        main()
    except (p.ArchiveError,OSError,ValueError,KeyError,TypeError,sqlite3.Error) as exc:
        print("Editor image preparation refused: "+(str(exc) if isinstance(exc,p.ArchiveError) else "validation_or_io_failure"),file=sys.stderr)
        sys.exit(1)
