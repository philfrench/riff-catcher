package uk.riffcatcher.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/** Lets the app the person picks (Drive, say) read the files being shared, and nothing else. */
public class Files extends ContentProvider {
    static File root(Context c) { return new File(c.getCacheDir(), "out"); }

    static Uri uri(Context c, File f) {
        String rel = f.getAbsolutePath().substring(root(c).getAbsolutePath().length() + 1);
        Uri.Builder b = new Uri.Builder().scheme("content").authority("uk.riffcatcher.app.files");
        for (String p : rel.split("/")) b.appendPath(p);
        return b.build();
    }

    private File file(Uri u) throws FileNotFoundException {
        try {
            File base = root(getContext()).getCanonicalFile();
            File f = new File(base, u.getPath()).getCanonicalFile();
            if (f.getPath().startsWith(base.getPath() + File.separator) && f.isFile()) return f;
        } catch (IOException ignored) { }
        throw new FileNotFoundException();
    }

    @Override public boolean onCreate() { return true; }

    @Override public ParcelFileDescriptor openFile(Uri u, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("read only");
        return ParcelFileDescriptor.open(file(u), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Cursor query(Uri u, String[] cols, String s, String[] a, String o) {
        try {
            File f = file(u);
            if (cols == null) cols = new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
            Object[] row = new Object[cols.length];
            for (int i = 0; i < cols.length; i++) {
                if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = f.getName();
                else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = f.length();
            }
            MatrixCursor c = new MatrixCursor(cols, 1);
            c.addRow(row);
            return c;
        } catch (FileNotFoundException e) { return null; }
    }

    static String type(String name) {
        return name.endsWith(".wav") ? "audio/x-wav" : name.endsWith(".mid") ? "audio/midi" : name.endsWith(".txt") ? "text/plain" : name.endsWith(".apk") ? "application/vnd.android.package-archive" : "application/octet-stream";
    }

    @Override public String getType(Uri u) { return type(String.valueOf(u.getLastPathSegment())); }
    @Override public Uri insert(Uri u, ContentValues v) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri u, String s, String[] a) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri u, ContentValues v, String s, String[] a) { throw new UnsupportedOperationException(); }
}
