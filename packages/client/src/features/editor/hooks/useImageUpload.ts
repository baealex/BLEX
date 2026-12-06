import { useCallback, useEffect, useRef, useState } from 'react';

export const useImageUpload = () => {
    const [imagePreview, setImagePreview] = useState<string | null>(null);
    const [imageFile, setImageFile] = useState<File | null>(null);
    const [imageDeleted, setImageDeleted] = useState(false);
    const readerRef = useRef<FileReader | null>(null);
    useEffect(() => () => readerRef.current?.abort(), []);

    const handleImageUpload = useCallback((file: File) => {
        if (file) {
            readerRef.current?.abort();
            setImageFile(file);
            setImageDeleted(false);
            const reader = new FileReader();
            readerRef.current = reader;
            reader.onload = (e) => {
                setImagePreview(e.target?.result as string);
            };
            reader.readAsDataURL(file);
        }
    }, []);

    const handleRemoveImage = useCallback(() => {
        readerRef.current?.abort();
        setImagePreview(null);
        setImageFile(null);
        setImageDeleted(true);
    }, []);

    const setImagePreviewUrl = useCallback((url: string | null) => {
        readerRef.current?.abort();
        setImagePreview(url);
        setImageFile(null);
        setImageDeleted(false);
    }, []);

    const markImageSaved = useCallback(() => {
        setImageFile(null);
        setImageDeleted(false);
    }, []);

    return {
        imagePreview,
        imageFile,
        imageDeleted,
        handleImageUpload,
        handleRemoveImage,
        setImagePreviewUrl,
        markImageSaved
    };
};
