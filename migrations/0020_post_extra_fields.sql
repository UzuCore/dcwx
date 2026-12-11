-- Two optional, plain-text post metadata fields. Labels are snapshots, not a global schema rewrite.
ALTER TABLE boards ADD COLUMN extra_label_1 TEXT NOT NULL DEFAULT '' CHECK(length(extra_label_1)<=40);
ALTER TABLE boards ADD COLUMN extra_label_2 TEXT NOT NULL DEFAULT '' CHECK(length(extra_label_2)<=40);
ALTER TABLE posts ADD COLUMN extra_label_1 TEXT NOT NULL DEFAULT '' CHECK(length(extra_label_1)<=40);
ALTER TABLE posts ADD COLUMN extra_label_2 TEXT NOT NULL DEFAULT '' CHECK(length(extra_label_2)<=40);
ALTER TABLE posts ADD COLUMN extra_value_1 TEXT NOT NULL DEFAULT '' CHECK(length(extra_value_1)<=500);
ALTER TABLE posts ADD COLUMN extra_value_2 TEXT NOT NULL DEFAULT '' CHECK(length(extra_value_2)<=500);
CREATE TRIGGER post_extra_insert_guard BEFORE INSERT ON posts BEGIN
 SELECT CASE WHEN (NEW.extra_label_1='' AND NEW.extra_value_1<>'') OR (NEW.extra_label_2='' AND NEW.extra_value_2<>'')
 OR ((NEW.extra_label_1<>'' OR NEW.extra_label_2<>'') AND NOT EXISTS(SELECT 1 FROM boards b WHERE b.id=NEW.board_id AND b.extra_label_1=NEW.extra_label_1 AND b.extra_label_2=NEW.extra_label_2))
 THEN RAISE(ABORT,'post_extra_invalid') END;
END;
CREATE TRIGGER post_extra_update_guard BEFORE UPDATE OF extra_label_1,extra_label_2,extra_value_1,extra_value_2 ON posts BEGIN
 SELECT CASE WHEN NEW.extra_label_1<>OLD.extra_label_1 OR NEW.extra_label_2<>OLD.extra_label_2 OR (NEW.extra_label_1='' AND NEW.extra_value_1<>'') OR (NEW.extra_label_2='' AND NEW.extra_value_2<>'') THEN RAISE(ABORT,'post_extra_invalid') END;
END;
