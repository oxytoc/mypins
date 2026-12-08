package com.selfgallery.app.infrastructure

import com.selfgallery.app.config.AppConfig
import io.minio.BucketExistsArgs
import io.minio.GetObjectArgs
import io.minio.GetPresignedObjectUrlArgs
import io.minio.MakeBucketArgs
import io.minio.MinioClient
import io.minio.PutObjectArgs
import io.minio.http.Method
import org.slf4j.LoggerFactory
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.util.concurrent.TimeUnit

class StorageUnavailableException(message: String) : Exception(message)

object MinioStorage {
    private val log = LoggerFactory.getLogger(MinioStorage::class.java)

    private var client: MinioClient? = null

    val available: Boolean get() = client != null

    fun init() {
        try {
            val minioClient = MinioClient.builder()
                .endpoint(AppConfig.minioEndpoint)
                .credentials(AppConfig.minioAccessKey, AppConfig.minioSecretKey)
                .build()

            val bucket = AppConfig.minioBucket
            if (!minioClient.bucketExists(BucketExistsArgs.builder().bucket(bucket).build())) {
                minioClient.makeBucket(MakeBucketArgs.builder().bucket(bucket).build())
                log.info("Created MinIO bucket '$bucket'")
            }

            client = minioClient
            log.info("MinIO connected: ${AppConfig.minioEndpoint}, bucket '$bucket'")
        } catch (e: Exception) {
            log.warn("MinIO not available, uploads disabled: ${e.message}")
        }
    }

    fun upload(key: String, data: ByteArray, contentType: String) {
        val minioClient = requireClient()
        minioClient.putObject(
            PutObjectArgs.builder()
                .bucket(AppConfig.minioBucket)
                .`object`(key)
                .stream(ByteArrayInputStream(data), data.size.toLong(), -1)
                .contentType(contentType)
                .build(),
        )
    }

    fun download(key: String): InputStream {
        val minioClient = requireClient()
        return minioClient.getObject(
            GetObjectArgs.builder()
                .bucket(AppConfig.minioBucket)
                .`object`(key)
                .build(),
        )
    }

    /** Размер объекта в байтах или null, если объекта нет. */
    fun stat(key: String): Long? = try {
        val minioClient = requireClient()
        minioClient.statObject(
            io.minio.StatObjectArgs.builder()
                .bucket(AppConfig.minioBucket)
                .`object`(key)
                .build(),
        ).size()
    } catch (e: io.minio.errors.ErrorResponseException) {
        if (e.errorResponse().code() == "NoSuchKey") null else throw e
    }

    /** Удаление объекта; отсутствие объекта ошибкой не считается. */
    fun delete(key: String) {
        val minioClient = requireClient()
        minioClient.removeObject(
            io.minio.RemoveObjectArgs.builder()
                .bucket(AppConfig.minioBucket)
                .`object`(key)
                .build(),
        )
    }

    fun presignedUploadUrl(key: String, expiryMinutes: Int): String {
        val minioClient = requireClient()
        return minioClient.getPresignedObjectUrl(
            GetPresignedObjectUrlArgs.builder()
                .method(Method.PUT)
                .bucket(AppConfig.minioBucket)
                .`object`(key)
                .expiry(expiryMinutes, TimeUnit.MINUTES)
                .build(),
        )
    }

    private fun requireClient(): MinioClient =
        client ?: throw StorageUnavailableException("Object storage is not available")
}
